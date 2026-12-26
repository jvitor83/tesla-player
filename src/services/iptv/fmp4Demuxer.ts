import { createFile, MP4BoxBuffer, DataStream, Endianness } from 'mp4box';
import type {
  DemuxedAudioCodec,
  DemuxedAudioFrame,
  DemuxedVideoFrame,
} from './mpegTsDemuxer';
import { t } from '../../i18n';

export interface Fmp4DemuxerCallbacks {
  onVideoFrame: (frame: DemuxedVideoFrame) => void;
  onAudioFrame: (frame: DemuxedAudioFrame) => void;
  onReady?: (info: {
    durationSec: number;
    isSeekable: boolean;
  }) => { handledStart?: boolean } | void;
  onUnsupportedAudio?: (codec: DemuxedAudioCodec, label: string) => void;
}

function prependStartCode4(nalu: Uint8Array): Uint8Array {
  const out = new Uint8Array(4 + nalu.byteLength);
  out[3] = 1;
  out.set(nalu, 4);
  return out;
}

function concatUint8Arrays(chunks: Uint8Array[]): Uint8Array {
  if (chunks.length === 1) return chunks[0];
  let total = 0;
  for (let i = 0; i < chunks.length; i++) {
    total += chunks[i].byteLength;
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (let i = 0; i < chunks.length; i++) {
    out.set(chunks[i], offset);
    offset += chunks[i].byteLength;
  }
  return out;
}

const AAC_SR_TABLE = [
  96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025,
  8000, 7350,
];

function buildAudioSpecificConfig(
  sampleRate: number,
  channels: number,
  objectType = 2
): Uint8Array {
  let srIdx = AAC_SR_TABLE.indexOf(sampleRate);
  if (srIdx < 0) srIdx = 3; // 48000 Hz default
  const ch = Math.max(1, Math.min(channels || 2, 7));
  return new Uint8Array([
    ((objectType & 0x1f) << 3) | ((srIdx & 0x0e) >> 1),
    ((srIdx & 0x01) << 7) | ((ch & 0x0f) << 3),
  ]);
}

function buildAdtsHeader(
  payloadLen: number,
  sampleRate: number,
  channels: number,
  objectType = 2
): Uint8Array {
  let srIdx = AAC_SR_TABLE.indexOf(sampleRate);
  if (srIdx < 0) srIdx = 3;
  const fullLen = payloadLen + 7;
  const profileMinus1 = Math.max(0, objectType - 1) & 0x03;
  const ch = Math.max(1, Math.min(channels || 2, 7));
  const hdr = new Uint8Array(7);
  hdr[0] = 0xff;
  hdr[1] = 0xf1;
  hdr[2] = (profileMinus1 << 6) | (srIdx << 2) | ((ch >> 2) & 0x01);
  hdr[3] = ((ch & 0x03) << 6) | ((fullLen >> 11) & 0x03);
  hdr[4] = (fullLen >> 3) & 0xff;
  hdr[5] = ((fullLen & 0x07) << 5) | 0x1f;
  hdr[6] = 0xfc;
  return hdr;
}

interface EsdsDescriptorNode {
  tag?: number;
  data?: Uint8Array;
  descs?: EsdsDescriptorNode[];
}

function findEsdsDecoderSpecificInfo(
  node: EsdsDescriptorNode | undefined
): Uint8Array | null {
  if (!node) return null;
  // MPEG-4 DecoderSpecificInfo tag is 0x05
  if (node.tag === 0x05 && node.data && node.data.byteLength > 0) {
    return new Uint8Array(node.data);
  }
  if (Array.isArray(node.descs)) {
    for (const child of node.descs) {
      const found = findEsdsDecoderSpecificInfo(child);
      if (found) return found;
    }
  }
  return null;
}

function computeTrackEditOffsetSec(
  entries: Array<{ segment_duration?: number; media_time?: number }> | undefined,
  movieTimescale: number,
  trackTimescale: number
): number {
  if (!Array.isArray(entries) || entries.length === 0) return 0;
  let emptyShiftSec = 0;
  for (const entry of entries) {
    const mediaTime = entry.media_time ?? 0;
    const segDur = entry.segment_duration ?? 0;
    if (mediaTime === -1) {
      if (movieTimescale > 0 && segDur > 0) {
        emptyShiftSec += segDur / movieTimescale;
      }
    } else {
      const mediaShiftSec = trackTimescale > 0 ? mediaTime / trackTimescale : 0;
      return emptyShiftSec - mediaShiftSec;
    }
  }
  return emptyShiftSec;
}

/**
 * MP4Box.js wrapper for fMP4 HLS segments (`.m4s` + `#EXT-X-MAP`) and direct `.mp4` VOD streams,
 * extracting exact avcC/hvcC + esds AudioSpecificConfig descriptors for drift-free WebCodecs decoding.
 */
export class Fmp4StreamDemuxer {
  private callbacks: Fmp4DemuxerCallbacks;
  private mp4boxfile = createFile();
  private fileOffset = 0;

  private videoTrackId: number | null = null;
  private audioTrackId: number | null = null;
  private videoCodecString = 'avc1.4D401F';
  private profileIndication = 77;
  private nalLengthSize = 4;
  private videoTimescale = 90000;
  private videoEditOffsetSec = 0;
  private videoDescription: Uint8Array | undefined = undefined;
  private spsAnnexB: Uint8Array[] = [];
  private ppsAnnexB: Uint8Array[] = [];

  private audioCodecString = 'mp4a.40.2';
  private audioSampleRate = 48000;
  private audioTimescale = 48000;
  private audioEditOffsetSec = 0;
  private audioChannels = 2;
  private audioAsc: Uint8Array = buildAudioSpecificConfig(48000, 2, 2);
  private durationSec = 0;
  private isSeekable = false;

  constructor(callbacks: Fmp4DemuxerCallbacks) {
    this.callbacks = callbacks;
    this.setupHandlers();
  }

  public reset(): void {
    this.mp4boxfile = createFile();
    this.fileOffset = 0;
    this.videoTrackId = null;
    this.audioTrackId = null;
    this.videoTimescale = 90000;
    this.videoEditOffsetSec = 0;
    this.videoDescription = undefined;
    this.audioTimescale = 48000;
    this.audioEditOffsetSec = 0;
    this.durationSec = 0;
    this.isSeekable = false;
    this.spsAnnexB = [];
    this.ppsAnnexB = [];
    this.setupHandlers();
  }

  public push(bytes: Uint8Array): void {
    if (!bytes || bytes.byteLength === 0) return;
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const mp4Buf = MP4BoxBuffer.fromArrayBuffer(copy.buffer, this.fileOffset);
    this.fileOffset += copy.byteLength;
    this.mp4boxfile.appendBuffer(mp4Buf);
  }

  public pushAtOffset(bytes: Uint8Array, offset: number): void {
    if (!bytes || bytes.byteLength === 0) return;
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const mp4Buf = MP4BoxBuffer.fromArrayBuffer(copy.buffer, offset);
    this.fileOffset = offset + copy.byteLength;
    this.mp4boxfile.appendBuffer(mp4Buf);
  }

  public seek(
    targetSec: number,
    onBeforeStart?: () => void
  ): { offset: number; timeSec: number } | null {
    if (!this.isSeekable || this.durationSec <= 0) return null;
    const clampedTarget = Math.max(
      0,
      Math.min(targetSec, Math.max(0, this.durationSec - 0.5))
    );

    const resetTrackReadState = () => {
      for (const tid of [this.videoTrackId, this.audioTrackId]) {
        if (tid === null) continue;
        const trak = this.mp4boxfile.getTrackById(tid) as unknown as {
          lastValidSample?: number;
          samples?: unknown[];
        } | null;
        if (trak && Array.isArray(trak.samples)) {
          trak.lastValidSample = 0;
          try {
            this.mp4boxfile.releaseUsedSamples(tid, trak.samples.length);
          } catch {
            // ignore
          }
        }
      }
    };

    try {
      resetTrackReadState();
      const firstSeek = this.mp4boxfile.seek(clampedTarget, true);
      let finalSeek = firstSeek;

      // Re-align audio and video to the exact video keyframe timestamp so A/V resumes locked on frame 1
      if (
        Number.isFinite(firstSeek.time) &&
        firstSeek.time >= 0 &&
        Math.abs(firstSeek.time - clampedTarget) > 0.05
      ) {
        resetTrackReadState();
        finalSeek = this.mp4boxfile.seek(firstSeek.time, true);
      }

      if (!Number.isFinite(finalSeek.offset) || finalSeek.offset < 0) {
        return null;
      }

      onBeforeStart?.();
      this.fileOffset = finalSeek.offset;
      this.mp4boxfile.start();
      return {
        offset: finalSeek.offset,
        timeSec: Math.max(0, finalSeek.time + this.videoEditOffsetSec),
      };
    } catch {
      return null;
    }
  }

  public flush(): void {
    try {
      this.mp4boxfile.flush();
    } catch {
      // ignore flush error on partial segment
    }
  }

  private setupHandlers(): void {
    this.mp4boxfile.onReady = (info) => {
      const movieTimescale = info.timescale || 1000;
      const vTrack = info.videoTracks?.[0];
      if (vTrack) {
        this.videoTrackId = vTrack.id;
        this.videoCodecString = vTrack.codec || 'avc1.4D401F';
        this.videoTimescale = vTrack.timescale || 90000;
        const trak = this.mp4boxfile.getTrackById(vTrack.id);
        const vElst = (
          trak as unknown as {
            edts?: {
              elst?: {
                entries?: Array<{
                  segment_duration?: number;
                  media_time?: number;
                }>;
              };
            };
          }
        )?.edts?.elst?.entries;
        this.videoEditOffsetSec = computeTrackEditOffsetSec(
          vElst,
          movieTimescale,
          this.videoTimescale
        );
        const entries = trak?.mdia?.minf?.stbl?.stsd?.entries || [];
        for (const entry of entries) {
          const typedEntry = entry as unknown as {
            avcC?: {
              AVCProfileIndication?: number;
              lengthSizeMinusOne?: number;
              SPS?: Array<{ data?: Uint8Array; nalu?: Uint8Array }>;
              PPS?: Array<{ data?: Uint8Array; nalu?: Uint8Array }>;
              write?: (ds: InstanceType<typeof DataStream>) => void;
            };
            hvcC?: {
              lengthSizeMinusOne?: number;
              write?: (ds: InstanceType<typeof DataStream>) => void;
            };
          };
          if (typedEntry.avcC) {
            const avcC = typedEntry.avcC;
            this.profileIndication = avcC.AVCProfileIndication ?? 77;
            this.nalLengthSize = (avcC.lengthSizeMinusOne ?? 3) + 1;
            this.spsAnnexB = (avcC.SPS || [])
              .map((s) => s.data || s.nalu)
              .filter((x): x is Uint8Array => Boolean(x))
              .map(prependStartCode4);
            this.ppsAnnexB = (avcC.PPS || [])
              .map((p) => p.data || p.nalu)
              .filter((x): x is Uint8Array => Boolean(x))
              .map(prependStartCode4);
            if (typeof avcC.write === 'function') {
              try {
                const ds = new DataStream(undefined, 0, Endianness.BIG_ENDIAN);
                avcC.write(ds);
                const endPos = Math.min(
                  ds.getPosition() || ds.buffer.byteLength,
                  ds.buffer.byteLength
                );
                if (ds.buffer && endPos > 8) {
                  this.videoDescription = new Uint8Array(
                    ds.buffer.slice(8, endPos)
                  );
                }
              } catch {
                // ignore avcC write failure
              }
            }
          } else if (typedEntry.hvcC) {
            const hvcC = typedEntry.hvcC;
            this.nalLengthSize = (hvcC.lengthSizeMinusOne ?? 3) + 1;
            if (typeof hvcC.write === 'function') {
              try {
                const ds = new DataStream(undefined, 0, Endianness.BIG_ENDIAN);
                hvcC.write(ds);
                const endPos = Math.min(
                  ds.getPosition() || ds.buffer.byteLength,
                  ds.buffer.byteLength
                );
                if (ds.buffer && endPos > 8) {
                  this.videoDescription = new Uint8Array(
                    ds.buffer.slice(8, endPos)
                  );
                }
              } catch {
                // ignore hvcC write failure
              }
            }
          }
        }
        this.mp4boxfile.setExtractionOptions(vTrack.id, 'video', {
          nbSamples: 1,
        });
      }

      const aTrack = info.audioTracks?.[0];
      if (aTrack) {
        const lowerCodec = (aTrack.codec || '').toLowerCase();
        if (
          lowerCodec.startsWith('ac-3') ||
          lowerCodec.startsWith('ec-3') ||
          lowerCodec.startsWith('ac3') ||
          lowerCodec.startsWith('eac3')
        ) {
          this.callbacks.onUnsupportedAudio?.(
            'ac3',
            t('iptv.audio.ac3Unsupported')
          );
        } else if (lowerCodec.startsWith('dts')) {
          this.callbacks.onUnsupportedAudio?.(
            'unknown',
            t('iptv.audio.dtsUnsupported')
          );
        } else {
          this.audioTrackId = aTrack.id;
          this.audioCodecString = aTrack.codec || 'mp4a.40.2';
          this.audioSampleRate = aTrack.audio?.sample_rate || 48000;
          this.audioTimescale = aTrack.timescale || this.audioSampleRate || 48000;
          this.audioChannels = aTrack.audio?.channel_count || 2;

          // Extract exact esds AudioSpecificConfig (crucial for HE-AAC / SBR & 5.1 AAC)
          let extractedAsc: Uint8Array | null = null;
          const aTrak = this.mp4boxfile.getTrackById(aTrack.id);
          const aElst = (
            aTrak as unknown as {
              edts?: {
                elst?: {
                  entries?: Array<{
                    segment_duration?: number;
                    media_time?: number;
                  }>;
                };
              };
            }
          )?.edts?.elst?.entries;
          this.audioEditOffsetSec = computeTrackEditOffsetSec(
            aElst,
            movieTimescale,
            this.audioTimescale
          );
          const aEntries = aTrak?.mdia?.minf?.stbl?.stsd?.entries || [];
          for (const aEntry of aEntries) {
            const esds = (
              aEntry as unknown as {
                esds?: { esd?: EsdsDescriptorNode };
              }
            ).esds;
            if (esds?.esd) {
              extractedAsc = findEsdsDecoderSpecificInfo(esds.esd);
              if (extractedAsc) break;
            }
          }

          this.audioAsc =
            extractedAsc ||
            buildAudioSpecificConfig(
              this.audioSampleRate,
              this.audioChannels,
              2
            );
          this.mp4boxfile.setExtractionOptions(aTrack.id, 'audio', {
            nbSamples: 1,
          });
        }
      }

      let durationSec = 0;
      if (info.duration && info.timescale) {
        durationSec = info.duration / info.timescale;
      } else if (vTrack?.duration && vTrack?.timescale) {
        durationSec = vTrack.duration / vTrack.timescale;
      } else if (aTrack?.duration && aTrack?.timescale) {
        durationSec = aTrack.duration / aTrack.timescale;
      }
      this.durationSec =
        Number.isFinite(durationSec) && durationSec > 0 ? durationSec : 0;

      const primaryTrackId = this.videoTrackId ?? this.audioTrackId;
      const primaryTrak =
        primaryTrackId !== null
          ? (this.mp4boxfile.getTrackById(primaryTrackId) as unknown as {
              samples?: unknown[];
            } | null)
          : null;
      const hasSampleTable = Boolean(
        primaryTrak &&
          Array.isArray(primaryTrak.samples) &&
          primaryTrak.samples.length > 0
      );
      this.isSeekable = this.durationSec > 1 && hasSampleTable;
      const readyResult = this.callbacks.onReady?.({
        durationSec: this.durationSec,
        isSeekable: this.isSeekable,
      });

      if (!readyResult?.handledStart) {
        this.mp4boxfile.start();
      }
    };

    this.mp4boxfile.onSamples = (trackId, _user, samples) => {
      if (trackId === this.videoTrackId) {
        for (const sample of samples) {
          if (!sample.data) continue;
          const data = sample.data;
          const view = new DataView(
            data.buffer,
            data.byteOffset,
            data.byteLength
          );
          let offset = 0;
          const nalus: Uint8Array[] = [];
          const isKey = Boolean(sample.is_sync);

          if (isKey) {
            for (const sps of this.spsAnnexB) nalus.push(sps);
            for (const pps of this.ppsAnnexB) nalus.push(pps);
          }

          while (offset + this.nalLengthSize <= data.byteLength) {
            let naluLen = 0;
            for (let i = 0; i < this.nalLengthSize; i++) {
              naluLen = (naluLen << 8) | view.getUint8(offset + i);
            }
            offset += this.nalLengthSize;
            if (naluLen > 0 && offset + naluLen <= data.byteLength) {
              nalus.push(
                prependStartCode4(data.subarray(offset, offset + naluLen))
              );
            }
            offset += naluLen;
          }

          if (nalus.length === 0) continue;
          const timescale = sample.timescale || this.videoTimescale;
          const ptsSec =
            (sample.cts ?? sample.dts ?? 0) / timescale +
            this.videoEditOffsetSec;
          const dtsSec =
            (sample.dts ?? sample.cts ?? 0) / timescale +
            this.videoEditOffsetSec;

          this.callbacks.onVideoFrame({
            codec:
              this.videoCodecString.startsWith('hev') ||
              this.videoCodecString.startsWith('hvc')
                ? 'hevc'
                : 'h264',
            codecString: this.videoCodecString,
            profileIndication: this.profileIndication,
            ptsSec,
            dtsSec,
            isKey,
            annexB: concatUint8Arrays(nalus),
            avccData: new Uint8Array(data),
            description: this.videoDescription,
            nalus,
            spsList: this.spsAnnexB,
            ppsList: this.ppsAnnexB,
          });
        }
        // Release extracted samples from mp4box memory immediately to keep RAM flat
        if (samples.length > 0) {
          const lastSample = samples[samples.length - 1];
          this.mp4boxfile.releaseUsedSamples(trackId, lastSample.number + 1);
        }
      } else if (trackId === this.audioTrackId) {
        for (const sample of samples) {
          if (!sample.data) continue;
          const timescale = sample.timescale || this.audioTimescale;
          const ptsSec =
            (sample.cts ?? sample.dts ?? 0) / timescale +
            this.audioEditOffsetSec;
          const durationSec =
            sample.duration > 0
              ? sample.duration / timescale
              : 1024 / this.audioSampleRate;
          const payload = new Uint8Array(sample.data);
          const lowerAudioCodec = this.audioCodecString.toLowerCase();
          const isMp3 =
            lowerAudioCodec.includes('mp3') ||
            lowerAudioCodec === 'mp4a.40.34' ||
            lowerAudioCodec === 'mp4a.69' ||
            lowerAudioCodec === 'mp4a.6b';
          const rawFrame = isMp3
            ? payload
            : concatUint8Arrays([
                buildAdtsHeader(
                  payload.byteLength,
                  this.audioSampleRate,
                  this.audioChannels,
                  2
                ),
                payload,
              ]);

          this.callbacks.onAudioFrame({
            codec: isMp3 ? 'mp3' : 'aac',
            codecString: isMp3 ? 'mp3' : this.audioCodecString,
            sampleRate: this.audioSampleRate,
            channels: this.audioChannels,
            ptsSec,
            durationSec,
            data: payload,
            rawFrame,
            description: isMp3 ? undefined : this.audioAsc,
          });
        }
        if (samples.length > 0) {
          const lastSample = samples[samples.length - 1];
          this.mp4boxfile.releaseUsedSamples(trackId, lastSample.number + 1);
        }
      }
    };
  }
}
