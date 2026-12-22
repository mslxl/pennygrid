// `task dev-* -- --empty`: the app as a fresh install, at every launch.
// The import order matters: the profile is named before the app reads Storage.

import "./src/dev/empty";
import "./App";
