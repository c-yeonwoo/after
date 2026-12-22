// Capacitor 8 and its tools consume the synchronous plist 3 API. In particular,
// native-run decodes nested USB device records with Buffer.toString("utf8").
const { build, parse } = require("plist-engine");

exports.build = build;
exports.parse = (input) =>
  parse(input, { bigint: false, operations: { createData: (bytes) => Buffer.from(bytes) } });
