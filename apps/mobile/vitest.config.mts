import { defineConfig } from "vitest/config";

// The tests here run with the rest of the repository's, where the app's own packages aren't
// installed (the app is outside the pnpm workspace). The app's tsconfig.json builds on one that
// comes with Expo, so the tests read a tsconfig of their own.
export default defineConfig({
  tsconfig: "tsconfig.test.json",
});
