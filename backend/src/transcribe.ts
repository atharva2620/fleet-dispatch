type Transcriber = (audio: Float32Array, options?: { sampling_rate?: number }) => Promise<{ text?: string }>;

let transcriberPromise: Promise<Transcriber> | null = null;

async function getTranscriber() {
  if (!transcriberPromise) {
    transcriberPromise = (async () => {
      const transformers = await import("@xenova/transformers");
      return (await transformers.pipeline(
        "automatic-speech-recognition",
        "Xenova/whisper-tiny.en",
      )) as Transcriber;
    })().catch(error=>{transcriberPromise=null;throw error;});
  }
  return transcriberPromise;
}

function readWav(buffer: Buffer) {
  if (buffer.length < 44 || buffer.toString("ascii", 0, 4) !== "RIFF") {
    throw new Error("Recorded audio must be WAV.");
  }
  let offset = 12;
  let channels = 1;
  let sampleRate = 16000;
  let bits = 16;
  let pcm=false;
  let dataOffset = 0;
  let dataBytes = Math.max(0, buffer.length - 44);
  while (offset + 8 <= buffer.length) {
    const id = buffer.toString("ascii", offset, offset + 4);
    const size = buffer.readUInt32LE(offset + 4);
    if (size>buffer.length-offset-8)throw Error("Incomplete WAV.");
    if (id === "fmt "&&size>=16) {
      pcm=buffer.readUInt16LE(offset+8)===1;
      channels = buffer.readUInt16LE(offset + 10);
      sampleRate = buffer.readUInt32LE(offset + 12);
      bits = buffer.readUInt16LE(offset + 22);
    }
    if (id === "data") {
      dataOffset = offset + 8;
      dataBytes = size;
      break;
    }
    offset += 8 + size + (size%2);
  }
  if(!pcm||!dataOffset||dataBytes>buffer.length-dataOffset||channels!==1||sampleRate!==16000)throw Error("Use a valid 16 kHz mono recording.");
  if (bits !== 16) throw new Error("Recorded WAV must be 16-bit PCM.");
  const samples = Math.floor(dataBytes / 2 / Math.max(channels, 1));
  const audio = new Float32Array(samples);
  for (let i = 0; i < samples; i += 1) {
    audio[i] = buffer.readInt16LE(dataOffset + i * channels * 2) / 32768;
  }
  return { audio, sampleRate };
}

export async function transcribeWav(buffer: Buffer) {
  const { audio, sampleRate } = readWav(buffer);
  if (audio.length < 1600) throw new Error("Recorded audio is too short to transcribe.");
  if(!audio.some(v=>Math.abs(v)>.002))throw Error("No speech detected. Please record again.");
  const transcriber = await getTranscriber();
  const result = await transcriber(audio, { sampling_rate: sampleRate });
  const text = String(result.text ?? "").trim();
  if (!text) throw new Error("Transcription returned no text.");
  return text;
}
