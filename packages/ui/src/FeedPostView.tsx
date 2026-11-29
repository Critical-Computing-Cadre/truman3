import type { LayoutKey } from "@truman3/core";
import type { ComponentType } from "react";
import { ClassicPost } from "./layouts/classic.tsx";
import { ForumPost } from "./layouts/forum.tsx";
import { PhotoPost } from "./layouts/photo.tsx";
import { ShortPost } from "./layouts/short-posts.tsx";
import { ShortVideoPost } from "./layouts/short-video.tsx";
import { VideoPost } from "./layouts/video.tsx";
import { usePlatform } from "./platform.tsx";
import type { FeedPostViewProps } from "./post-props.ts";

const LAYOUTS: Record<LayoutKey, ComponentType<FeedPostViewProps>> = {
  classic: ClassicPost,
  forum: ForumPost,
  "short-posts": ShortPost,
  photo: PhotoPost,
  "short-video": ShortVideoPost,
  video: VideoPost,
  // A streaming site has no feed of posts. Where one of its posts is drawn, it's as a video.
  live: VideoPost,
};

/**
 * A post as participants see it, arranged by this platform's layout. Both apps draw this same
 * component, so what a researcher sees while building a study is what a participant will see.
 */
export function FeedPostView(props: FeedPostViewProps) {
  const Layout = LAYOUTS[usePlatform().layout];
  return <Layout {...props} />;
}
