export type MicrophoneOwner = "dive" | "dictation";

let holder: MicrophoneOwner | undefined;

export function claimMicrophone(owner: MicrophoneOwner): boolean {
  if (holder !== undefined && holder !== owner) return false;
  holder = owner;
  return true;
}

export function releaseMicrophone(owner: MicrophoneOwner): void {
  if (holder === owner) holder = undefined;
}
