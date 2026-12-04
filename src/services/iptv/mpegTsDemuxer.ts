export type DemuxedVideoCodec = 'h264' | 'hevc';
export type DemuxedAudioCodec = 'aac' | 'mp3' | 'ac3' | 'unknown';

export interface DemuxedVideoFrame {
  codec: DemuxedVideoCodec;
  codecString: string;
  profileIndication: number;
  ptsSec: number;
  dtsSec: number;
  isKey: boolean;
  /** Complete Annex-B Access Unit (with SPS/PPS prepended on keyframes) for MPEG-TS WebCodecs VideoDecoder */
  annexB: Uint8Array;
  /** Optional AVCC/HVCC sample payload for MP4/fMP4 WebCodecs VideoDecoder (paired with `description`) */
  avccData?: Uint8Array;
  /** Optional avcC/hvcC decoder configuration record for MP4/fMP4 WebCodecs VideoDecoder */
  description?: Uint8Array;
  /** Individual Annex-B NALUs (with 00 00 00 01 start code) for TinyH264 WASM fallback */
  nalus: Uint8Array[];
  spsList: Uint8Array[];
  ppsList: Uint8Array[];
}

export interface DemuxedAudioFrame {
  codec: DemuxedAudioCodec;
  codecString: string;
  sampleRate: number;
  channels: number;
  ptsSec: number;
  durationSec: number;
  /** Raw elementary audio payload (stripped ADTS payload for AAC; frame bytes for MP3) */
  data: Uint8Array;
  /** Full ADTS/MP3 bytes (used for AudioContext.decodeAudioData fallback) */
  rawFrame: Uint8Array;
  /** 2-byte AudioSpecificConfig for AAC WebCodecs AudioDecoder */
  description?: Uint8Array;
}

export interface MpegTsDemuxerCallbacks {
  onVideoFrame: (frame: DemuxedVideoFrame) => void;
  onAudioFrame: (frame: DemuxedAudioFrame) => void;
  onUnsupportedAudio?: (codec: DemuxedAudioCodec, label: string) => void;
}

const TS_PACKET_SIZE = 188;
const TS_SYNC_BYTE = 0x47;
const PTS_WRAP_90K = 8589934592; // 2^33
const PTS_HALF_WRAP_90K = 4294967296; // 2^32

const AAC_SAMPLE_RATES = [
  96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025,
  8000, 7350,
];

const MPEG1_SAMPLE_RATES = [44100, 48000, 32000];
const MPEG2_SAMPLE_RATES = [22050, 24000, 16000];
const MPEG25_SAMPLE_RATES = [11025, 12000, 8000];

function toHexByte(n: number): string {
  return (n & 0xff).toString(16).padStart(2, '0').toUpperCase();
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

function prependStartCode4(nalu: Uint8Array): Uint8Array {
  const out = new Uint8Array(4 + nalu.byteLength);
  out[3] = 1;
  out.set(nalu, 4);
  return out;
}

function hasValidPtsMarkers(data: Uint8Array, offset: number): boolean {
  return (
    (data[offset] & 0x01) === 1 &&
    (data[offset + 2] & 0x01) === 1 &&
    (data[offset + 4] & 0x01) === 1
  );
}

function parsePts90k(data: Uint8Array, offset: number): number {
  const b0 = data[offset];
  const b1 = data[offset + 1];
  const b2 = data[offset + 2];
  const b3 = data[offset + 3];
  const b4 = data[offset + 4];
  return (
    (b0 & 0x0e) * 536870912 +
    b1 * 4194304 +
    (b2 & 0xfe) * 16384 +
    b3 * 128 +
    ((b4 & 0xfe) >>> 1)
  );
}

/**
 * Splits an Annex-B byte stream into raw NAL units (without start codes).
 */
function splitAnnexBNalus(data: Uint8Array): Uint8Array[] {
  const nalus: Uint8Array[] = [];
  const len = data.byteLength;
  let i = 0;
  let naluStart = -1;

  while (i < len) {
    // Check 3-byte (00 00 01) or 4-byte (00 00 00 01) start code
    if (
      i + 2 < len &&
      data[i] === 0 &&
      data[i + 1] === 0 &&
      (data[i + 2] === 1 || (i + 3 < len && data[i + 2] === 0 && data[i + 3] === 1))
    ) {
      const startCodeLen = data[i + 2] === 1 ? 3 : 4;
      if (naluStart >= 0 && i > naluStart) {
        nalus.push(data.subarray(naluStart, i));
      }
      i += startCodeLen;
      naluStart = i;
    } else {
      i += 1;
    }
  }

  if (naluStart >= 0 && len > naluStart) {
    nalus.push(data.subarray(naluStart, len));
  }
  return nalus;
}

function parseMpegAudioHeader(data: Uint8Array): {
  sampleRate: number;
  channels: number;
  durationSec: number;
} {
  for (let i = 0; i + 4 <= data.byteLength; i++) {
    if (data[i] === 0xff && (data[i + 1] & 0xe0) === 0xe0) {
      const versionBits = (data[i + 1] >> 3) & 0x03;
      const layerBits = (data[i + 1] >> 1) & 0x03;
      const srIdx = (data[i + 2] >> 2) & 0x03;
      const channelMode = (data[i + 3] >> 6) & 0x03;
      if (srIdx === 3 || versionBits === 1 || layerBits === 0) continue;

      const srTable =
        versionBits === 3
          ? MPEG1_SAMPLE_RATES
          : versionBits === 2
          ? MPEG2_SAMPLE_RATES
          : MPEG25_SAMPLE_RATES;
      const sampleRate = srTable[srIdx] || 48000;
      const channels = channelMode === 3 ? 1 : 2;
      const samplesPerFrame =
        layerBits === 3 ? 384 : versionBits === 3 || layerBits === 2 ? 1152 : 576;
      return {
        sampleRate,
        channels,
        durationSec: samplesPerFrame / sampleRate,
      };
    }
  }
  return { sampleRate: 48000, channels: 2, durationSec: 1152 / 48000 };
}

/**
 * Lightweight streaming MPEG-TS (188-byte packet) demuxer for live IPTV & HLS `.ts` segments.
 * Extracts H.264 / HEVC Annex-B Access Units and AAC ADTS / MP3 audio frames with unwrapped 90kHz PTS.
 */
export class MpegTsDemuxer {
  private callbacks: MpegTsDemuxerCallbacks;
  private residual: Uint8Array = new Uint8Array(0);

  private pmtPid: number | null = null;
  private videoPid: number | null = null;
  private videoCodec: DemuxedVideoCodec | null = null;
  private audioPid: number | null = null;
  private audioCodec: DemuxedAudioCodec | null = null;
  private reportedUnsupportedAudio = false;

  private videoPesChunks: Uint8Array[] = [];
  private audioPesChunks: Uint8Array[] = [];
  private audioAdtsResidual: Uint8Array = new Uint8Array(0);
  private lastAudioPtsSec: number | null = null;
  private lastVideoPtsSec: number | null = null;
  private lastVideoFrameDurSec = 1 / 30;

  // Latest parameter sets for keyframe prepending & codec strings
  private latestSps: Uint8Array | null = null;
  private latestPps: Uint8Array | null = null;
  private latestVps: Uint8Array | null = null;
  private latestVideoCodecString = 'avc1.4D401F';
  private latestProfileIndication = 77;

  // 33-bit 90kHz PTS unwrap state
  private lastRawPts90k: number | null = null;
  private ptsWrapOffset90k = 0;

  constructor(callbacks: MpegTsDemuxerCallbacks) {
    this.callbacks = callbacks;
  }

  public resetDiscontinuity(): void {
    this.flush();
    this.residual = new Uint8Array(0);
    this.audioAdtsResidual = new Uint8Array(0);
    this.lastAudioPtsSec = null;
    this.lastVideoPtsSec = null;
    this.lastVideoFrameDurSec = 1 / 30;
    this.lastRawPts90k = null;
    this.ptsWrapOffset90k = 0;
  }

  public resetAll(): void {
    this.residual = new Uint8Array(0);
    this.pmtPid = null;
    this.videoPid = null;
    this.videoCodec = null;
    this.audioPid = null;
    this.audioCodec = null;
    this.reportedUnsupportedAudio = false;
    this.videoPesChunks = [];
    this.audioPesChunks = [];
    this.audioAdtsResidual = new Uint8Array(0);
    this.lastAudioPtsSec = null;
    this.lastVideoPtsSec = null;
    this.lastVideoFrameDurSec = 1 / 30;
    this.latestSps = null;
    this.latestPps = null;
    this.latestVps = null;
    this.latestVideoCodecString = 'avc1.4D401F';
    this.latestProfileIndication = 77;
    this.lastRawPts90k = null;
    this.ptsWrapOffset90k = 0;
  }

  public push(chunk: Uint8Array): void {
    if (!chunk || chunk.byteLength === 0) return;

    let buf: Uint8Array;
    if (this.residual.byteLength > 0) {
      buf = new Uint8Array(this.residual.byteLength + chunk.byteLength);
      buf.set(this.residual, 0);
      buf.set(chunk, this.residual.byteLength);
    } else {
      buf = chunk;
    }

    let offset = 0;
    const len = buf.byteLength;

    while (offset + TS_PACKET_SIZE <= len) {
      if (buf[offset] !== TS_SYNC_BYTE) {
        // Resync on next valid 0x47 boundary
        let found = -1;
        for (let i = offset + 1; i + TS_PACKET_SIZE <= len; i++) {
          if (
            buf[i] === TS_SYNC_BYTE &&
            (i + TS_PACKET_SIZE >= len || buf[i + TS_PACKET_SIZE] === TS_SYNC_BYTE)
          ) {
            found = i;
            break;
          }
        }
        if (found < 0) {
          offset = len;
          break;
        }
        offset = found;
        if (offset + TS_PACKET_SIZE > len) break;
      }

      this.parseTsPacket(buf, offset);
      offset += TS_PACKET_SIZE;
    }

    if (offset < len) {
      this.residual = buf.slice(offset);
    } else {
      this.residual = new Uint8Array(0);
    }
  }

  public flush(): void {
    if (this.videoPesChunks.length > 0) {
      this.emitVideoPes(concatUint8Arrays(this.videoPesChunks));
      this.videoPesChunks = [];
    }
    if (this.audioPesChunks.length > 0) {
      this.emitAudioPes(concatUint8Arrays(this.audioPesChunks));
      this.audioPesChunks = [];
    }
  }

  private unwrapPtsSec(rawPts90k: number): number {
    if (this.lastRawPts90k !== null) {
      const diff = rawPts90k - this.lastRawPts90k;
      if (diff < -PTS_HALF_WRAP_90K) {
        this.ptsWrapOffset90k += PTS_WRAP_90K;
      } else if (diff > PTS_HALF_WRAP_90K && this.ptsWrapOffset90k >= PTS_WRAP_90K) {
        this.ptsWrapOffset90k -= PTS_WRAP_90K;
      }
    }
    this.lastRawPts90k = rawPts90k;
    return (rawPts90k + this.ptsWrapOffset90k) / 90000;
  }

  private parseTsPacket(buf: Uint8Array, offset: number): void {
    const b1 = buf[offset + 1];
    const b2 = buf[offset + 2];
    const b3 = buf[offset + 3];

    // Skip transport error indicator
    if ((b1 & 0x80) !== 0) return;

    const pusi = (b1 & 0x40) !== 0;
    const pid = ((b1 & 0x1f) << 8) | b2;
    const afc = (b3 >> 4) & 0x03;

    // Adaptation-only or reserved packet
    if (afc === 0 || afc === 2) return;

    let payloadStart = offset + 4;
    if (afc === 3) {
      const adaptLen = buf[offset + 4];
      payloadStart = offset + 5 + adaptLen;
    }

    const packetEnd = offset + TS_PACKET_SIZE;
    if (payloadStart >= packetEnd) return;

    if (pid === 0x0000) {
      this.parsePat(buf, payloadStart, packetEnd, pusi);
      return;
    }

    if (this.pmtPid !== null && pid === this.pmtPid) {
      this.parsePmt(buf, payloadStart, packetEnd, pusi);
      return;
    }

    if (this.videoPid !== null && pid === this.videoPid) {
      if (pusi && this.videoPesChunks.length > 0) {
        this.emitVideoPes(concatUint8Arrays(this.videoPesChunks));
        this.videoPesChunks = [];
      }
      if (pusi || this.videoPesChunks.length > 0) {
        this.videoPesChunks.push(buf.slice(payloadStart, packetEnd));
      }
      return;
    }

    if (this.audioPid !== null && pid === this.audioPid) {
      if (pusi && this.audioPesChunks.length > 0) {
        this.emitAudioPes(concatUint8Arrays(this.audioPesChunks));
        this.audioPesChunks = [];
      }
      if (pusi || this.audioPesChunks.length > 0) {
        this.audioPesChunks.push(buf.slice(payloadStart, packetEnd));
      }
    }
  }

  private parsePat(
    buf: Uint8Array,
    start: number,
    end: number,
    pusi: boolean
  ): void {
    let pos = start;
    if (pusi) {
      const pointerField = buf[pos];
      pos += 1 + pointerField;
    }
    if (pos + 8 > end) return;
    if (buf[pos] !== 0x00) return; // PAT table_id must be 0x00

    const sectionLength = ((buf[pos + 1] & 0x0f) << 8) | buf[pos + 2];
    const sectionEnd = Math.min(end, pos + 3 + sectionLength - 4);
    let entryPos = pos + 8;

    while (entryPos + 4 <= sectionEnd) {
      const programNum = (buf[entryPos] << 8) | buf[entryPos + 1];
      const pid = ((buf[entryPos + 2] & 0x1f) << 8) | buf[entryPos + 3];
      if (programNum !== 0) {
        this.pmtPid = pid;
        return;
      }
      entryPos += 4;
    }
  }

  private parsePmt(
    buf: Uint8Array,
    start: number,
    end: number,
    pusi: boolean
  ): void {
    let pos = start;
    if (pusi) {
      const pointerField = buf[pos];
      pos += 1 + pointerField;
    }
    if (pos + 12 > end) return;
    if (buf[pos] !== 0x02) return; // PMT table_id must be 0x02

    const sectionLength = ((buf[pos + 1] & 0x0f) << 8) | buf[pos + 2];
    const programInfoLen = ((buf[pos + 10] & 0x0f) << 8) | buf[pos + 11];
    const sectionEnd = Math.min(end, pos + 3 + sectionLength - 4);

    let streamPos = pos + 12 + programInfoLen;
    let foundVideoPid: number | null = null;
    let foundVideoCodec: DemuxedVideoCodec | null = null;
    let foundAudioPid: number | null = null;
    let foundAudioCodec: DemuxedAudioCodec | null = null;
    let foundUnsupportedAudio: DemuxedAudioCodec | null = null;

    while (streamPos + 5 <= sectionEnd) {
      const streamType = buf[streamPos];
      const elementaryPid =
        ((buf[streamPos + 1] & 0x1f) << 8) | buf[streamPos + 2];
      const esInfoLen =
        ((buf[streamPos + 3] & 0x0f) << 8) | buf[streamPos + 4];
      const descStart = streamPos + 5;
      const descEnd = Math.min(sectionEnd, descStart + esInfoLen);

      if (streamType === 0x1b && foundVideoPid === null) {
        foundVideoPid = elementaryPid;
        foundVideoCodec = 'h264';
      } else if (streamType === 0x24 && foundVideoPid === null) {
        foundVideoPid = elementaryPid;
        foundVideoCodec = 'hevc';
      } else if (streamType === 0x0f && foundAudioPid === null) {
        foundAudioPid = elementaryPid;
        foundAudioCodec = 'aac';
      } else if (
        (streamType === 0x03 || streamType === 0x04) &&
        foundAudioPid === null
      ) {
        foundAudioPid = elementaryPid;
        foundAudioCodec = 'mp3';
      } else if (streamType === 0x81 || streamType === 0x87) {
        foundUnsupportedAudio = 'ac3';
      } else if (streamType === 0x06) {
        // Inspect DVB descriptors for AC-3 (0x6a) or E-AC-3 (0x7a)
        let dp = descStart;
        while (dp + 2 <= descEnd) {
          const tag = buf[dp];
          const dlen = buf[dp + 1];
          if (tag === 0x6a || tag === 0x7a) {
            foundUnsupportedAudio = 'ac3';
            break;
          }
          dp += 2 + dlen;
        }
      }

      streamPos = descEnd;
    }

    if (foundVideoPid !== null && foundVideoCodec !== null) {
      this.videoPid = foundVideoPid;
      this.videoCodec = foundVideoCodec;
    }
    if (foundAudioPid !== null && foundAudioCodec !== null) {
      this.audioPid = foundAudioPid;
      this.audioCodec = foundAudioCodec;
    } else if (
      foundAudioPid === null &&
      foundUnsupportedAudio !== null &&
      !this.reportedUnsupportedAudio
    ) {
      this.reportedUnsupportedAudio = true;
      this.callbacks.onUnsupportedAudio?.(
        foundUnsupportedAudio,
        'Áudio Dolby AC-3/E-AC-3 não é decodificado nativamente pelo navegador.'
      );
    }
  }

  private parsePesHeader(pes: Uint8Array): {
    payload: Uint8Array;
    ptsSec: number | null;
    dtsSec: number | null;
  } | null {
    if (pes.byteLength < 9) return null;
    if (pes[0] !== 0x00 || pes[1] !== 0x00 || pes[2] !== 0x01) return null;

    const ptsDtsFlags = (pes[7] >> 6) & 0x03;
    const headerDataLen = pes[8];
    const payloadOffset = 9 + headerDataLen;
    if (payloadOffset >= pes.byteLength) return null;

    let ptsSec: number | null = null;
    let dtsSec: number | null = null;
    let rawPts90k: number | null = null;

    if (
      (ptsDtsFlags === 2 || ptsDtsFlags === 3) &&
      pes.byteLength >= 14 &&
      hasValidPtsMarkers(pes, 9)
    ) {
      rawPts90k = parsePts90k(pes, 9);
      ptsSec = this.unwrapPtsSec(rawPts90k);
      dtsSec = ptsSec;
    }
    if (
      ptsDtsFlags === 3 &&
      pes.byteLength >= 19 &&
      rawPts90k !== null &&
      ptsSec !== null &&
      hasValidPtsMarkers(pes, 14)
    ) {
      const rawDts90k = parsePts90k(pes, 14);
      let delta90k = rawDts90k - rawPts90k;
      if (delta90k > PTS_HALF_WRAP_90K) delta90k -= PTS_WRAP_90K;
      else if (delta90k < -PTS_HALF_WRAP_90K) delta90k += PTS_WRAP_90K;
      dtsSec = ptsSec + delta90k / 90000;
    }

    return {
      payload: pes.subarray(payloadOffset),
      ptsSec,
      dtsSec,
    };
  }

  private emitVideoPes(pes: Uint8Array): void {
    const parsed = this.parsePesHeader(pes);
    if (!parsed || !this.videoCodec) return;

    let ptsSec = parsed.ptsSec;
    if (ptsSec === null) {
      if (this.lastVideoPtsSec === null) return;
      ptsSec = this.lastVideoPtsSec + this.lastVideoFrameDurSec;
    } else if (this.lastVideoPtsSec !== null) {
      const delta = ptsSec - this.lastVideoPtsSec;
      if (delta >= 0.008 && delta <= 0.1) {
        this.lastVideoFrameDurSec = delta;
      }
    }
    const dtsSec = parsed.dtsSec ?? ptsSec;

    const rawNalus = splitAnnexBNalus(parsed.payload);
    if (rawNalus.length === 0) return;

    let hasVcl = false;
    let isKey = false;
    let hasSpsInAu = false;
    let hasPpsInAu = false;
    let hasVpsInAu = false;
    const filteredNalus: Uint8Array[] = [];

    if (this.videoCodec === 'h264') {
      for (let i = 0; i < rawNalus.length; i++) {
        const nalu = rawNalus[i];
        if (nalu.byteLength === 0) continue;
        const nalType = nalu[0] & 0x1f;
        if (nalType === 7) {
          this.latestSps = nalu.slice();
          hasSpsInAu = true;
          if (nalu.byteLength >= 4) {
            this.latestProfileIndication = nalu[1];
            this.latestVideoCodecString = `avc1.${toHexByte(nalu[1])}${toHexByte(
              nalu[2]
            )}${toHexByte(nalu[3])}`;
          }
          filteredNalus.push(prependStartCode4(nalu));
        } else if (nalType === 8) {
          this.latestPps = nalu.slice();
          hasPpsInAu = true;
          filteredNalus.push(prependStartCode4(nalu));
        } else if (nalType === 5) {
          isKey = true;
          hasVcl = true;
          filteredNalus.push(prependStartCode4(nalu));
        } else if (nalType >= 1 && nalType <= 4) {
          hasVcl = true;
          filteredNalus.push(prependStartCode4(nalu));
        } else if (nalType === 6) {
          // Keep SEI
          filteredNalus.push(prependStartCode4(nalu));
        }
      }

      if (!hasVcl) return;

      const finalNalus: Uint8Array[] = [];
      if (isKey) {
        if (!hasSpsInAu && this.latestSps) {
          finalNalus.push(prependStartCode4(this.latestSps));
        }
        if (!hasPpsInAu && this.latestPps) {
          finalNalus.push(prependStartCode4(this.latestPps));
        }
      }
      for (let i = 0; i < filteredNalus.length; i++) {
        finalNalus.push(filteredNalus[i]);
      }

      this.lastVideoPtsSec = ptsSec;
      this.callbacks.onVideoFrame({
        codec: 'h264',
        codecString: this.latestVideoCodecString,
        profileIndication: this.latestProfileIndication,
        ptsSec,
        dtsSec,
        isKey,
        annexB: concatUint8Arrays(finalNalus),
        nalus: finalNalus,
        spsList: this.latestSps ? [prependStartCode4(this.latestSps)] : [],
        ppsList: this.latestPps ? [prependStartCode4(this.latestPps)] : [],
      });
    } else if (this.videoCodec === 'hevc') {
      for (let i = 0; i < rawNalus.length; i++) {
        const nalu = rawNalus[i];
        if (nalu.byteLength < 2) continue;
        const nalType = (nalu[0] >> 1) & 0x3f;
        if (nalType === 32) {
          this.latestVps = nalu.slice();
          hasVpsInAu = true;
          filteredNalus.push(prependStartCode4(nalu));
        } else if (nalType === 33) {
          this.latestSps = nalu.slice();
          hasSpsInAu = true;
          filteredNalus.push(prependStartCode4(nalu));
        } else if (nalType === 34) {
          this.latestPps = nalu.slice();
          hasPpsInAu = true;
          filteredNalus.push(prependStartCode4(nalu));
        } else if (nalType === 19 || nalType === 20 || nalType === 21) {
          isKey = true;
          hasVcl = true;
          filteredNalus.push(prependStartCode4(nalu));
        } else if (nalType <= 31) {
          hasVcl = true;
          filteredNalus.push(prependStartCode4(nalu));
        }
      }

      if (!hasVcl) return;

      const finalNalus: Uint8Array[] = [];
      if (isKey) {
        if (!hasVpsInAu && this.latestVps) {
          finalNalus.push(prependStartCode4(this.latestVps));
        }
        if (!hasSpsInAu && this.latestSps) {
          finalNalus.push(prependStartCode4(this.latestSps));
        }
        if (!hasPpsInAu && this.latestPps) {
          finalNalus.push(prependStartCode4(this.latestPps));
        }
      }
      for (let i = 0; i < filteredNalus.length; i++) {
        finalNalus.push(filteredNalus[i]);
      }

      this.lastVideoPtsSec = ptsSec;
      this.callbacks.onVideoFrame({
        codec: 'hevc',
        codecString: 'hev1.1.6.L93.B0',
        profileIndication: 0,
        ptsSec,
        dtsSec,
        isKey,
        annexB: concatUint8Arrays(finalNalus),
        nalus: finalNalus,
        spsList: [],
        ppsList: [],
      });
    }
  }

  private emitAudioPes(pes: Uint8Array): void {
    const parsed = this.parsePesHeader(pes);
    if (!parsed || !this.audioCodec) return;

    const basePts = parsed.ptsSec ?? this.lastAudioPtsSec;
    if (basePts === null) return;

    if (this.audioCodec === 'aac') {
      const residualLen = this.audioAdtsResidual.byteLength;
      let data: Uint8Array;
      if (residualLen > 0) {
        data = new Uint8Array(residualLen + parsed.payload.byteLength);
        data.set(this.audioAdtsResidual, 0);
        data.set(parsed.payload, residualLen);
      } else {
        data = parsed.payload;
      }

      let offset = 0;
      let pesFrameIdx = 0;
      const len = data.byteLength;

      while (offset + 7 <= len) {
        // Syncword 0xFFF (12 bits) + layer bits must be 00
        if (data[offset] !== 0xff || (data[offset + 1] & 0xf6) !== 0xf0) {
          offset += 1;
          continue;
        }

        const protectionAbsent = data[offset + 1] & 0x01;
        const headerLen = protectionAbsent ? 7 : 9;
        const profileMinus1 = (data[offset + 2] >> 6) & 0x03;
        const srIdx = (data[offset + 2] >> 2) & 0x0f;
        const channelConfig =
          ((data[offset + 2] & 0x01) << 2) | ((data[offset + 3] >> 6) & 0x03);
        const frameLen =
          ((data[offset + 3] & 0x03) << 11) |
          (data[offset + 4] << 3) |
          ((data[offset + 5] >> 5) & 0x07);

        if (frameLen < headerLen || srIdx >= AAC_SAMPLE_RATES.length) {
          offset += 1;
          continue;
        }

        if (offset + frameLen > len) {
          break; // Incomplete ADTS frame; wait for next PES packet
        }

        const sampleRate = AAC_SAMPLE_RATES[srIdx];
        const channels = channelConfig === 7 ? 8 : Math.max(1, channelConfig || 2);
        const audioObjectType = profileMinus1 + 1;
        const durationSec = 1024 / sampleRate;

        let ptsSec: number;
        if (residualLen > 0 && offset < residualLen && this.lastAudioPtsSec !== null) {
          ptsSec = this.lastAudioPtsSec;
        } else {
          ptsSec = basePts + pesFrameIdx * durationSec;
          pesFrameIdx += 1;
        }
        this.lastAudioPtsSec = ptsSec + durationSec;

        const asc = new Uint8Array([
          ((audioObjectType & 0x1f) << 3) | ((srIdx & 0x0e) >> 1),
          ((srIdx & 0x01) << 7) | ((channelConfig & 0x0f) << 3),
        ]);

        const rawFrame = data.slice(offset, offset + frameLen);
        const rawPayload = data.slice(offset + headerLen, offset + frameLen);

        this.callbacks.onAudioFrame({
          codec: 'aac',
          codecString: `mp4a.40.${audioObjectType}`,
          sampleRate,
          channels,
          ptsSec,
          durationSec,
          data: rawPayload,
          rawFrame,
          description: asc,
        });

        offset += frameLen;
      }

      if (offset < len && len - offset <= 16384) {
        this.audioAdtsResidual = data.slice(offset);
      } else {
        this.audioAdtsResidual = new Uint8Array(0);
      }
      return;
    }

    if (this.audioCodec === 'mp3') {
      const info = parseMpegAudioHeader(parsed.payload);
      const copy = parsed.payload.slice();
      this.lastAudioPtsSec = basePts + info.durationSec;
      this.callbacks.onAudioFrame({
        codec: 'mp3',
        codecString: 'mp3',
        sampleRate: info.sampleRate,
        channels: info.channels,
        ptsSec: basePts,
        durationSec: info.durationSec,
        data: copy,
        rawFrame: copy,
      });
    }
  }
}
