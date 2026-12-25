// `task dev-* -- --demo`: the app with a year of made-up data, at every launch.
// The import order matters: the profile is named before the app reads Storage.

import "./src/dev/demo";
import "./src/dev/demoData";
import "./App";
