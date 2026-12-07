// eslint-disable-next-line no-control-regex
const OSC_RE = /[\u001b\u009d]\][^\u0007\u001b]*(?:\u0007|\u001b\\?)/g;

const ANSI_RE =
  // eslint-disable-next-line no-control-regex
  /[\u001b\u009b][[()#;?]*(?:[0-9]{1,4}(?:;[0-9]{0,4})*)?[0-9A-PR-TZcf-ntqry=><~]|\u001b[@-Z\\-_]/g;

// eslint-disable-next-line no-control-regex
const CONTROL_RE = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g;

export function sanitizeText(value: string): string {
  if (!value) return "";
  return value.replace(OSC_RE, "").replace(ANSI_RE, "").replace(CONTROL_RE, "");
}
