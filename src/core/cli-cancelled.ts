export class CliCancelled extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CliCancelled";
  }
}
