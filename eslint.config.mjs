import cds from '@sap/cds/eslint.config.mjs'

export default [
  ...cds.recommended,
  {
    ignores: [
      "**/gen/**",
      "**/dist/**",
      "**/libs/**",
      "**/sapui5/**",
      "**/.cds/**",
      "**/node_modules/**"
    ]
  },
  {
    languageOptions: {
      globals: {
        window: "readonly",
        document: "readonly",
        MutationObserver: "readonly",
        console: "readonly",
        fetch: "readonly",
        AbortSignal: "readonly",
        sap: "readonly"
      }
    },
    rules: {
      "no-console": "off",
      "preserve-caught-error": "off",
      "no-empty": "off"
    }
  }
]