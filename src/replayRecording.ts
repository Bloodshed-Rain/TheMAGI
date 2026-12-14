// Modern Slippi containers reserve four bytes for the raw stream length.
// While recording, slippi-js can parse the frames already on disk even when
// this field is still zero. That partial recording must never get a game ID.
const HEADER = Buffer.from("7b55037261775b2455236c", "hex");

export class ReplayNotReadyError extends Error {
  constructor() {
    super("Recording incomplete. Wait for Slippi to finish writing the replay.");
  }
}

export function checkReplayLength(header: Buffer, size: number): void {
  if (!header.subarray(0, HEADER.length).equals(HEADER)) return; // legacy raw stream
  const length = header.length >= 15 ? header.readUInt32BE(11) : 0;
  if (!length || size < 15 + length) throw new ReplayNotReadyError();
}
