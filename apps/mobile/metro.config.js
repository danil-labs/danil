const { getDefaultConfig } = require("expo/metro-config");
const path = require("node:path");

const config = getDefaultConfig(__dirname);
// `@danil/{attention,carry,chat,computers,design,fleet,protocol,tasks}` are linked from ../../packages; Metro only sees files it watches.
config.watchFolders = [path.resolve(__dirname, "../../packages")];
module.exports = config;
