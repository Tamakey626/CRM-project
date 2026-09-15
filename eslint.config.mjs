import cds from '@sap/cds/eslint.config.mjs'

export default [
  ...cds.recommended,
  {
    ignores: [
      "**/gen/**",
      "**/dist/**",
      "**/libs/**",
      "**/gen/**",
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