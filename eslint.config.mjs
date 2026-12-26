import js from "@eslint/js";

export default [
	{ ignores: ["lib/**"] },
	js.configs.recommended,
	{
		languageOptions: {
			ecmaVersion: 2025,
			sourceType: "module",
			globals: {
				Blob: "readonly",
				Deno: "readonly",
				Image: "readonly",
				TextDecoder: "readonly",
				TextEncoder: "readonly",
				URL: "readonly",
				addEventListener: "readonly",
				atob: "readonly",
				btoa: "readonly",
				confirm: "readonly",
				console: "readonly",
				document: "readonly",
				getComputedStyle: "readonly",
				setTimeout: "readonly"
			}
		},
		rules: {
			"indent": [
				"error",
				"tab",
				{
					"SwitchCase": 1
				}
			],
			"linebreak-style": [
				"error",
				"unix"
			],
			"quotes": [
				"error",
				"double"
			],
			"semi": [
				"error",
				"always"
			],
			"no-console": [
				"warn"
			],
			"no-empty": [
				"error",
				{
					"allowEmptyCatch": true
				}
			]
		}
	}
];
