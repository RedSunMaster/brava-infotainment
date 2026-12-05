// Builds the phone web app into relay/public: node webapp/build.js
const webpack = require("webpack");
webpack(require("./webpack.config.js"), (error, stats) => {
	if (error || stats.hasErrors()) { console.error(error ?? stats.toString("errors-only")); process.exit(1); }
	console.log("Built relay/public");
});
