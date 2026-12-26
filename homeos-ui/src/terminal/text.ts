// Colours, cursor moves and window titles that programs print for terminals.
const CODES = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|[@-Z\\-_])/g

export const plainLog = (text: string) => text.replace(CODES, '').replace(/\r+\n/g, '\n').replace(/[^\n]*\r/g, '')

/** CasaOS keeps the connection open after the shell ends, so its last words are the only sign. */
export const saysGoodbye = (end: string) => /(?:^|[\r\n]|[#$%>] )(?:exit|logout)\n$/.test(end.replace(CODES, '').replace(/\r\n/g, '\n'))
