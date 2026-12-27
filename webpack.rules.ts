import type { ModuleOptions } from "webpack";

export const rules: Required<ModuleOptions>["rules"] = [
	// Add support for native node modules
	{
		// We're specifying native_modules in the test because the asset relocator loader generates a
		// "fake" .node file which is really a cjs file.
		test: /native_modules[/\\].+\.node$/,
		use: "node-loader",
	},
	// webpack.rules.ts
	{
		test: /[/\\]node_modules[/\\].+\.(m?js|node)$/,
		parser: { amd: false },
		exclude: [
			/node_modules[/\\]mapbox-gl/,
			/node_modules[/\\]three/,
			/node_modules[/\\]@mui/,
			/node_modules[/\\]@emotion/,
		],
		use: {
			loader: "@vercel/webpack-asset-relocator-loader",
			options: { outputAssetBase: "native_modules" },
		},
	},
	{
		test: /\.tsx?$/,
		exclude: /(node_modules|\.webpack)/,
		use: {
			loader: "ts-loader",
			options: {
				transpileOnly: true,
			},
		},
	},
	// `import source from "./file.py?raw"` returns the file's text (the music download driver, written out for Python to run).
	{
		resourceQuery: /raw/,
		type: "asset/source",
	},
	{
		test: /\.svg$/,
		use: [
			{
				loader: "@svgr/webpack",
				options: {
					svgoConfig: {
						plugins: [{ name: "removeViewBox", active: false }],
					},
				},
			},
		],
	},
];
