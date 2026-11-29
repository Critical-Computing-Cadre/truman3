# Where the sample streams come from

Both videos here are joined from the Video platform sample's clips, which are cut from NASA
footage. NASA's footage is in the public domain. NASA's guidelines ask that it be credited, and
that it not be used to suggest NASA endorses anything. The channels that stream them are made up,
and aren't NASA.

Nothing was re-encoded. `scripts/starter-stream-join.swift` puts the clips end to end as they are.
Each clip's original sound had already been replaced with a soft chord, since NASA's videos
sometimes use licensed music. `studies/starters/video-platform/CREDITS.md` says which NASA video
each clip is from, who to credit, and which stretch was cut.

| File               | Made from, in order                                                           | Length |
| ------------------ | ----------------------------------------------------------------------------- | ------ |
| `launch-watch.mp4` | `artemis-launch.mp4`, `space-station.mp4`, `mars-landing.mp4`, `red-spot.mp4` | 2:20   |
| `sun-and-sea.mp4`  | `solar-flare.mp4`, `eclipse.mp4`, `el-nino.mp4`                               | 1:36   |

Credits for the footage: NASA; NASA/JPL-Caltech; NASA's Goddard Space Flight Center; NASA's Goddard
Space Flight Center/SDO; NASA's Goddard Space Flight Center, from NOAA's DSCOVR.

Each `.jpg` beside a video is its poster: the poster of the first clip in it.

The faces in `media/actors` are the same ones the Photo sample uses.

A real stream can be up to an hour. These are short so the sample is small. Each stream ends when
its video does, and its channel then says it's offline, as it would on a real site.
