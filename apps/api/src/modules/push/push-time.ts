/** Compare zero-padded HH:mm wall-clock strings after timezone conversion. */
export function isLocalTimeDue(nowTime: string, configuredTime: string) {
  return nowTime >= configuredTime;
}
