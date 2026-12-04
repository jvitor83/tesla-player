import { createFile, MP4BoxBuffer } from 'mp4box';
import type {
  DemuxedAudioFrame,
  DemuxedVideoFrame,
} from './mpegTsDemuxer';

export interface Fmp4DemuxerCallbacks {
  onVideoFrame: (frame: DemuxedVideoFrame) => void;
  onAudioFrame: (frame: DemuxedAudioFrame) => void;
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

/**
 * MP4Box.js wrapper for fMP4 HLS segments (`.m4s` + `#EXT-X-MAP`) and direct `.mp4` streams,
 * emitting the exact same frame types as `MpegTsDemuxer`.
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
  private spsAnnexB: Uint8Array[] = [];
  private ppsAnnexB: Uint8Array[] = [];

  private audioCodecString = 'mp4a.40.2';
  private audioSampleRate = 48000;
  private audioChannels = 2;
  private audioAsc: Uint8Array = buildAudioSpecificConfig(48000, 2, 2);

  constructor(callbacks: Fmp4DemuxerCallbacks) {
    this.callbacks = callbacks;
    this.setupHandlers();
  }

  public reset(): void {
    this.mp4boxfile = createFile();
    this.fileOffset = 0;
    this.videoTrackId = null;
    this.audioTrackId = null;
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

  public flush(): void {
    try {
      this.mp4boxfile.flush();
    } catch {
      // ignore flush error on partial segment
    }
  }

  private setupHandlers(): void {
    this.mp4boxfile.onReady = (info) => {
      const vTrack = info.videoTracks?.[0];
      if (vTrack) {
        this.videoTrackId = vTrack.id;
        this.videoCodecString = vTrack.codec || 'avc1.4D401F';
        const trak = this.mp4boxfile.getTrackById(vTrack.id);
        const entries = trak?.mdia?.minf?.stbl?.stsd?.entries || [];
        for (const entry of entries) {
          const avcC = (
            entry as unknown as {
              avcC?: {
                AVCProfileIndication?: number;
                lengthSizeMinusOne?: number;
                SPS?: Array<{ data?: Uint8Array; nalu?: Uint8Array }>;
                PPS?: Array<{ data?: Uint8Array; nalu?: Uint8Array }>;
              };
            }
          ).avcC;
          if (avcC) {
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
          }
        }
        this.mp4boxfile.setExtractionOptions(vTrack.id, 'video', {
          nbSamples: 1,
        });
      }

      const aTrack = info.audioTracks?.[0];
      if (aTrack) {
        this.audioTrackId = aTrack.id;
        this.audioCodecString = aTrack.codec || 'mp4a.40.2';
        this.audioSampleRate = aTrack.audio?.sample_rate || 48000;
        this.audioChannels = aTrack.audio?.channel_count || 2;
        this.audioAsc = buildAudioSpecificConfig(
          this.audioSampleRate,
          this.audioChannels,
          2
        );
        this.mp4boxfile.setExtractionOptions(aTrack.id, 'audio', {
          nbSamples: 1,
        });
      }

      this.mp4boxfile.start();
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
              nalus.push(prependStartCode4(data.subarray(offset, offset + naluLen)));
            }
            offset += naluLen;
          }

          if (nalus.length === 0) continue;
          const timescale = sample.timescale || 90000;
          const ptsSec = (sample.cts ?? sample.dts ?? 0) / timescale;
          const dtsSec = (sample.dts ?? sample.cts ?? 0) / timescale;

          this.callbacks.onVideoFrame({
            codec: this.videoCodecString.startsWith('hev') || this.videoCodecString.startsWith('hvc')
              ? 'hevc'
              : 'h264',
            codecString: this.videoCodecString,
            profileIndication: this.profileIndication,
            ptsSec,
            dtsSec,
            isKey,
            annexB: concatUint8Arrays(nalus),
            nalus,
            spsList: this.spsAnnexB,
            ppsList: this.ppsAnnexB,
          });
        }
        // Release extracted samples from mp4box memory immediately to keep live RAM flat
        if (samples.length > 0) {
          const lastSample = samples[samples.length - 1];
          this.mp4boxfile.releaseUsedSamples(trackId, lastSample.number + 1);
        }
      } else if (trackId === this.audioTrackId) {
        for (const sample of samples) {
          if (!sample.data) continue;
          const timescale = sample.timescale || this.audioSampleRate || 48000;
          const ptsSec = (sample.cts ?? sample.dts ?? 0) / timescale;
          const durationSec =
            sample.duration > 0
              ? sample.duration / timescale
              : 1024 / this.audioSampleRate;
          const payload = new Uint8Array(sample.data);
          const isMp3 = this.audioCodecString.toLowerCase().includes('mp3');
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
