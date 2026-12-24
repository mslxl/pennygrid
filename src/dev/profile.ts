// The development data profile of this run. `dev-empty.tsx` and `dev-demo.tsx`
// import `empty.ts` or `demo.ts` before the app, which name one here; the
// app's own entry never does, so a normal run and a release have none.

import { Wealth } from "wealth-native";

export let devProfile = "";
/** This launch just began: what an earlier one left in the profile goes. */
export let devProfileFresh = false;

export function startDevProfile(name: "empty" | "demo"): void {
  devProfileFresh = Wealth.devStartProfile(name);
  devProfile = name;
}
