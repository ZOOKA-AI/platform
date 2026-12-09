import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { VideoStream } from "@/components/tv/video-stream";
import { TV_VIDEOS } from "@/lib/tv/videos";

test("the TV catalog renders one playable card per video in either language", () => {
  for (const lang of ["ar", "en"] as const) {
    const markup = renderToStaticMarkup(createElement(VideoStream, { lang, videos: TV_VIDEOS, continuous: false }));
    for (const video of TV_VIDEOS) {
      expect(markup.split(`href="/tv?v=${video.id}"`)).toHaveLength(2);
    }
  }
});
