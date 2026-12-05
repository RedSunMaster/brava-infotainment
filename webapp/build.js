// Builds the phone web app into relay/public: node webapp/build.js
const fs = require("fs");
const path = require("path");
const webpack = require("webpack");
webpack(require("./webpack.config.js"), (error, stats) => {
	if (error || stats.hasErrors()) { console.error(error ?? stats.toString("errors-only")); process.exit(1); }
	// The installable app's own files keep their names.
	fs.cpSync(path.join(__dirname, "static"), path.join(__dirname, "../relay/public"), { recursive: true });
	console.log("Built relay/public");
});
