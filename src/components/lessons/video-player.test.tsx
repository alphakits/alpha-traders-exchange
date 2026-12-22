import React from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { VideoPlayer } from "./video-player";
import { lessons } from "@/lib/content";

vi.mock("next-intl", () => ({ useLocale: () => "en" }));
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it("does not show a buffering overlay when a loaded lesson is paused", () => {
  const { container } = render(<VideoPlayer asset={lessons[0].assets} title="Candles" onVideoPlay={()=>{}} onVideoComplete={()=>{}} />);
  const video = container.querySelector("video")!;
  fireEvent.loadedMetadata(video);
  fireEvent.waiting(video);
  expect(screen.queryByText("Loading video...")).toBeNull();
  Object.defineProperty(video, "paused", { configurable: true, value: false });
  fireEvent.waiting(video);
  expect(screen.queryByText("Loading video...")).not.toBeNull();
  fireEvent.pause(video);
  expect(screen.queryByText("Loading video...")).toBeNull();
});

it("keeps a media error visible when the player pauses", () => {
  const onError = vi.fn();
  const { container } = render(<VideoPlayer asset={lessons[0].assets} title="Candles" onVideoPlay={()=>{}} onVideoComplete={()=>{}} onVideoError={onError} />);
  const video = container.querySelector("video")!;
  fireEvent.error(video);
  fireEvent.pause(video);
  expect(screen.queryByText("This video could not be loaded inside the lesson.")).not.toBeNull();
  expect(onError).toHaveBeenCalledOnce();
});

const props = { asset: lessons[0].assets, title: "Candles", onVideoPlay: vi.fn(), onVideoComplete: vi.fn() };

it("restores late local progress once and ignores subsequent stale progress while watching", () => {
  const {container, rerender} = render(<VideoPlayer {...props} />);
  const video = container.querySelector("video")!;
  Object.defineProperties(video, { readyState: {value: 1}, duration: {value: 1603} });
  fireEvent.loadedMetadata(video);
  rerender(<VideoPlayer {...props} initialTimeSeconds={359} />);
  expect(video.currentTime).toBe(359);
  video.currentTime = 369;
  fireEvent.playing(video);
  rerender(<VideoPlayer {...props} initialTimeSeconds={362} />);
  expect(video.currentTime).toBe(369);
});

it("restores position and speed on retry and never saves the load reset as progress", () => {
  const save = vi.fn();
  const {container} = render(<VideoPlayer {...props} onVideoTimeUpdate={save} />);
  const video = container.querySelector("video")!;
  const play = vi.spyOn(video, "play").mockResolvedValue();
  vi.spyOn(video, "load").mockImplementation(() => { video.currentTime = 0; video.playbackRate = 1; });
  video.currentTime = 362.5;
  video.playbackRate = 1.5;
  fireEvent.timeUpdate(video);
  fireEvent.error(video);
  fireEvent.click(screen.getByRole("button", {name: "Retry video"}));
  fireEvent.timeUpdate(video);
  expect(play).toHaveBeenCalledOnce();
  expect(save.mock.calls).toEqual([[362.5]]);
  fireEvent.loadedMetadata(video);
  expect(video.currentTime).toBe(362.5);
  expect(video.playbackRate).toBe(1.5);
});

it("retries a sustained stall only once, even when the parent re-renders", () => {
  vi.useFakeTimers();
  const report = vi.fn();
  const {container, rerender} = render(<VideoPlayer {...props} onVideoError={() => {}} />);
  const video = container.querySelector("video")!;
  Object.defineProperty(video, "paused", { value: false });
  const load = vi.spyOn(video, "load").mockImplementation(() => {});
  vi.spyOn(video, "play").mockResolvedValue();
  video.currentTime = 360;
  fireEvent.playing(video);
  fireEvent.waiting(video);
  act(() => vi.advanceTimersByTime(6000));
  rerender(<VideoPlayer {...props} onVideoError={report} />);
  act(() => vi.advanceTimersByTime(6000));
  expect(load).toHaveBeenCalledOnce();
  expect(report).not.toHaveBeenCalled();
  act(() => vi.advanceTimersByTime(30000));
  expect(load).toHaveBeenCalledOnce();
  expect(report).toHaveBeenCalledOnce();
  expect(screen.getByRole("button", {name: "Retry video"})).toBeTruthy();
});

it("does not restart a paused lesson or a short buffer", () => {
  vi.useFakeTimers();
  const {container} = render(<VideoPlayer {...props}/>);
  const video = container.querySelector("video")!;
  const load = vi.spyOn(video, "load").mockImplementation(() => {});
  act(() => vi.advanceTimersByTime(20000));
  expect(screen.queryByRole("button")).toBeNull();
  Object.defineProperty(video, "paused", { configurable: true, value: false });
  fireEvent.waiting(video);
  act(() => vi.advanceTimersByTime(2000));
  fireEvent.playing(video);
  fireEvent.waiting(video);
  Object.defineProperty(video, "paused", { value: true });
  fireEvent.pause(video);
  act(() => vi.advanceTimersByTime(30000));
  expect(load).not.toHaveBeenCalled();
});

it("clears a WebKit wait after a seek when playback advances without another playing event", () => {
  vi.useFakeTimers();
  const {container} = render(<VideoPlayer {...props} />);
  const video = container.querySelector("video")!;
  Object.defineProperties(video, { paused: {value:false}, readyState: {value:2} });
  const load = vi.spyOn(video, "load").mockImplementation(() => {});
  fireEvent.playing(video);
  fireEvent.waiting(video);
  video.currentTime = 356;
  fireEvent.seeked(video);
  fireEvent.timeUpdate(video);
  expect(screen.queryByText("Loading video...")).not.toBeNull();
  video.currentTime += 0.25;
  fireEvent.timeUpdate(video);
  expect(screen.queryByText("Loading video...")).toBeNull();
  act(() => vi.advanceTimersByTime(15000));
  expect(load).not.toHaveBeenCalled();
});
