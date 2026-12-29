// Builds the phone web app into relay/public: node webapp/build.js
//
// The 3D tab's car is a project of its own, brava-viewer, which is not in this (public) repository. Its built site is copied
// in from BRAVA_VIEWER, or from its usual place on the owner's computer.
const fs = require("fs");
const path = require("path");
const webpack = require("webpack");
webpack(require("./webpack.config.js"), (error, stats) => {
	if (error || stats.hasErrors()) { console.error(error ?? stats.toString("errors-only")); process.exit(1); }
	// The installable app's own files keep their names.
	fs.cpSync(path.join(__dirname, "static"), path.join(__dirname, "../relay/public"), { recursive: true });
	const viewer = process.env.BRAVA_VIEWER ?? path.join(__dirname, "../../../../Projects/brava-viewer/dist");
	if (fs.existsSync(path.join(viewer, "index.html"))) fs.cpSync(viewer, path.join(__dirname, "../relay/public/3d"), { recursive: true });
	else console.warn(`No built brava-viewer in ${viewer}. Deploying this takes the car off the 3D tab.`);
	console.log("Built relay/public");
});
