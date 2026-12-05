// The phone web app: npx webpack --config webapp/webpack.config.js  (output: relay/public, served by the relay).
const path = require("path");
const webpack = require("webpack");
const HtmlWebpackPlugin = require("html-webpack-plugin");
module.exports = {
	mode: "production",
	entry: path.resolve(__dirname, "app.ts"),
	output: { path: path.resolve(__dirname, "../relay/public"), filename: "app.[contenthash:8].js", publicPath: "/", clean: true },
	resolve: { extensions: [".ts", ".js"] },
	module: {
		rules: [
			{ test: /\.ts$/, exclude: /node_modules/, use: { loader: "ts-loader", options: { transpileOnly: true, compilerOptions: { module: "esnext" } } } },
			{ test: /\.css$/, use: ["style-loader", "css-loader"] },
			{ test: /\.(webmanifest|svg|glb|jpg)$/, type: "asset/resource", generator: { filename: "[name][ext]" } },
		],
	},
	plugins: [
		// src/constants.ts reads this; the web app gets its token from the relay instead, so none is built in.
		new webpack.DefinePlugin({ "process.env.MAPBOX_TOKEN": JSON.stringify("") }),
		new HtmlWebpackPlugin({ template: path.resolve(__dirname, "index.html") }),
	],
	performance: { hints: false },
};
