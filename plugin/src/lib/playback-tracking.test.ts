import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DebugLogger } from "./debug-log";
import { createPlaybackTrackingManager } from "./playback-tracking";
import type { SafeHttp } from "./safe-http";

function createMockLogger(): DebugLogger {
  const fn = vi.fn() as unknown as DebugLogger;
  fn.debug = vi.fn();
  fn.warn = vi.fn();
  fn.error = vi.fn();
  return fn;
}

describe("createPlaybackTrackingManager", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("delegates server reporting to WebView in browser playback mode with mediaSourceId", async () => {
    const post = vi.fn().mockResolvedValue({ status: 204, statusCode: 204, data: "", text: "" });
    const onProgressUpdated = vi.fn();

    const manager = createPlaybackTrackingManager({
      core: {
        status: { position: 30, duration: 600, paused: false },
        seekTo: vi.fn(),
        osd: vi.fn(),
      } as unknown as typeof iina.core,
      http: { post } as unknown as SafeHttp,
      preferences: { get: vi.fn((k: string) => (k === "sync_playback_progress" ? true : false)) } as unknown as typeof iina.preferences,
      buildEmbyHeaders: () => ({}),
      fetchPlaybackInfo: vi.fn().mockResolvedValue({
        PlaySessionId: "ps-1",
        MediaSources: [{ Id: "ms-real-1" }],
      }),
      fetchItemMetadata: vi.fn().mockResolvedValue({ Id: "item-1", Name: "Episode 1" }),
      secondsToTicks: (s) => Math.floor(s * 10_000_000),
      ticksToSeconds: (t) => t / 10_000_000,
      onProgressUpdated,
      log: createMockLogger(),
    });

    await manager.startPlaybackTracking("https://emby.test", "item-1", "key-1", "user-1", 0, true);
    await vi.advanceTimersByTimeAsync(10_000);

    expect(post).not.toHaveBeenCalled();
    expect(onProgressUpdated).toHaveBeenCalledWith(
      expect.objectContaining({
        itemId: "item-1",
        event: "start",
        mediaSourceId: "item-1",
        shouldReportToServer: true,
      }),
    );
    expect(onProgressUpdated).toHaveBeenCalledWith(
      expect.objectContaining({
        itemId: "item-1",
        event: "progress",
        shouldReportToServer: true,
      }),
    );

    manager.stopPlaybackTracking();
  });

  it("marks shouldReportToServer=false in direct playback mode so WebView does not double-report", async () => {
    const post = vi.fn().mockResolvedValue({ status: 204, statusCode: 204, data: "", text: "" });
    const onProgressUpdated = vi.fn();

    const manager = createPlaybackTrackingManager({
      core: {
        status: { position: 45, duration: 600, paused: false },
        seekTo: vi.fn(),
        osd: vi.fn(),
      } as unknown as typeof iina.core,
      http: { post } as unknown as SafeHttp,
      preferences: { get: vi.fn((k: string) => (k === "sync_playback_progress" ? true : false)) } as unknown as typeof iina.preferences,
      buildEmbyHeaders: () => ({}),
      fetchPlaybackInfo: vi.fn().mockResolvedValue({
        PlaySessionId: "ps-2",
        MediaSources: [{ Id: "ms-real-2" }],
      }),
      fetchItemMetadata: vi.fn().mockResolvedValue({ Id: "item-2", Name: "Movie" }),
      secondsToTicks: (s) => Math.floor(s * 10_000_000),
      ticksToSeconds: (t) => t / 10_000_000,
      onProgressUpdated,
      log: createMockLogger(),
    });

    await manager.startPlaybackTracking("https://emby.test", "item-2", "key-2", "user-2", 0, false);
    await vi.advanceTimersByTimeAsync(10_000);

    expect(post).toHaveBeenCalledWith(
      "https://emby.test/Sessions/Playing/Progress?api_key=key-2",
      expect.objectContaining({
        data: expect.objectContaining({
          ItemId: "item-2",
          MediaSourceId: "ms-real-2",
        }),
      }),
    );
    expect(onProgressUpdated).toHaveBeenCalledWith(
      expect.objectContaining({
        itemId: "item-2",
        mediaSourceId: "ms-real-2",
        shouldReportToServer: false,
      }),
    );

    manager.stopPlaybackTracking();
  });
});
