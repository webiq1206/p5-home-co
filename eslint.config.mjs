import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
  // Tests and one-off scripts build fixtures and poke at saved JSON; `any` and require() are how they do it.
  {
    files: ["tests/**", "scripts/**"],
    rules: {
      "@typescript-eslint/no-explicit-any": "off",
      "@typescript-eslint/no-require-imports": "off",
      "@typescript-eslint/no-this-alias": "off",
      "@typescript-eslint/ban-ts-comment": "off",
      "@next/next/no-assign-module-variable": "off",
    },
  },
  // The shared document estimator reads model output and saved records of several versions at its edges.
  // Its checks are its own guards and tests (hash-checked across the five sites), not this rule.
  {
    files: ["lib/p5/**", "components/P5*.tsx", "app/api/p5-estimator/**", "app/admin/p5-estimators/**"],
    rules: {
      "@typescript-eslint/no-explicit-any": "off",
      // The estimator is one long client component written before these compiler rules existed. It is held by
      // its own browser checks on every site; it leaves by full page loads on purpose, so its state is dropped.
      "react-hooks/purity": "off",
      "react-hooks/immutability": "off",
      "react-hooks/set-state-in-effect": "off",
      "@next/next/no-html-link-for-pages": "off",
    },
  },
]);

export default eslintConfig;
