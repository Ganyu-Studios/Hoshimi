import { describe, expect, it, type Mock } from "vitest";
import { NodeError, PlayerError } from "../../src/classes/Errors";
import { defineFilter, FilterRegistry, FilterScope } from "../../src/registry/FiltersRegistry";
import { PluginCapabilities } from "../../src/registry/PluginRegistry";
import { AudioOutput, FilterType } from "../../src/types/Filters";
import type { FilterManagerStructure } from "../../src/types/Structures";
import { AudioOutputData, DefaultFilterPreset } from "../../src/util/constants";
import { createRealManager, createRealNode, createRealPlayer } from "../helpers";

// The filters a Lavalink node advertises on its own, in /v4/info.
const CoreFilters = [
    "volume",
    "equalizer",
    "karaoke",
    "timescale",
    "tremolo",
    "vibrato",
    "rotation",
    "distortion",
    "channelMix",
    "lowPass",
];
const DspxPlugin = "lavadspx-plugin";
const FilterPlugin = "lavalink-filter-plugin";
const AllFilters = [...CoreFilters, "low-pass", "high-pass", "echo", "normalization", "reverb"];

/** A bare node, for what only needs the registry. */
const bareNode = (plugins: string[]) =>
    ({ id: "n", isNodelink: () => false, info: { plugins: plugins.map((name) => ({ name })), filters: ["echo"] } }) as never;

/** A player on a node with these filters and plugins, and what it last sent there. */
function setup(filters: string[] = CoreFilters, plugins: string[] = []) {
    const manager = createRealManager();
    const node = createRealNode(manager);
    node.info = { filters, plugins: plugins.map((name) => ({ name })), isNodelink: false } as never;

    const { filterManager: fm } = createRealPlayer(manager);
    const sent = () => (node.updatePlayer as unknown as Mock).mock.calls.at(-1)?.[0].playerOptions.filters;

    return { manager, node, fm, sent };
}

const withPlugins = () => setup(AllFilters, [DspxPlugin, FilterPlugin]);

type Apply = (fm: FilterManagerStructure) => Promise<unknown>;

describe("FilterRegistry", () => {
    it("tells the echo of each plugin apart", () => {
        const both = bareNode([FilterPlugin, DspxPlugin]);

        expect(FilterRegistry.resolve(FilterType.Echo, both)).toMatchObject({ scope: FilterScope.Plugin, pluginName: FilterPlugin });

        const dspx = FilterRegistry.resolve(FilterType.DSPXEcho, both);
        expect(dspx).toMatchObject({ scope: FilterScope.Plugin, capability: PluginCapabilities.Dspx, wireName: FilterType.Echo });
        expect(dspx?.pluginName).toBeUndefined();

        const dspxOnly = bareNode([DspxPlugin]);
        expect(FilterRegistry.resolve(FilterType.DSPXEcho, dspxOnly)).not.toBeNull();
        expect(FilterRegistry.resolve(FilterType.Echo, dspxOnly)).toBeNull();
    });

    it("knows which names are plugins and which are filters", () => {
        expect(FilterRegistry.isPluginName(FilterPlugin)).toBe(true);
        for (const name of ["echo", "low-pass", "my-fork-plugin"]) expect(FilterRegistry.isPluginName(name)).toBe(false);

        // Known, even on a node that cannot use it.
        expect(FilterRegistry.resolve(FilterType.Echo, bareNode([]))).toBeNull();
        expect(FilterRegistry.isKnown(FilterType.Echo)).toBe(true);
        expect(FilterRegistry.isKnown("myFilter")).toBe(false);
    });

    it("defineFilter returns what it gets", () => {
        const registration = { name: "passthrough", scope: FilterScope.Core };
        expect(defineFilter(registration)).toBe(registration);
    });
});

describe("the filter setters", () => {
    it.each<[string, Apply, Record<string, unknown>]>([
        ["setVolume", (fm) => fm.setVolume(2), { volume: 2 }],
        ["setKaraoke", (fm) => fm.setKaraoke(), { karaoke: DefaultFilterPreset.Karaoke }],
        ["setTremolo", (fm) => fm.setTremolo(), { tremolo: { frequency: 4, depth: 0.8 } }],
        ["setVibrato", (fm) => fm.setVibrato(), { vibrato: { frequency: 4, depth: 0.8 } }],
        ["setLowPass", (fm) => fm.setLowPass(), { lowPass: { smoothing: 20 } }],
        ["setDistortion", (fm) => fm.setDistortion(), { distortion: DefaultFilterPreset.Distortion }],
        ["setNightcore", (fm) => fm.setNightcore(), { timescale: DefaultFilterPreset.Nightcore }],
        ["setVaporwave", (fm) => fm.setVaporwave(), { timescale: DefaultFilterPreset.Vaporwave }],
        ["setAudioOutput", (fm) => fm.setAudioOutput(AudioOutput.Mono), { channelMix: AudioOutputData.mono }],
        ["setEQBand", (fm) => fm.setEQBand({ band: 0, gain: 0.25 }), { equalizer: [{ band: 0, gain: 0.25 }] }],
        ["the deprecated apply", (fm) => fm.apply(FilterType.Volume, 2), { volume: 2 }],
    ])("%s sends that filter alone", async (_, apply, expected) => {
        const { fm, sent } = setup();
        await apply(fm);

        expect(sent()).toEqual(expected);
    });

    it.each<[string, Apply, Record<string, unknown>]>([
        ["dspx.setLowPass", (fm) => fm.dspx.setLowPass({ cutoffFrequency: 5 }), { "low-pass": { boostFactor: 0, cutoffFrequency: 5 } }],
        ["dspx.setHighPass", (fm) => fm.dspx.setHighPass(), { "high-pass": DefaultFilterPreset.DSPXHighPass }],
        ["dspx.setNormalization", (fm) => fm.dspx.setNormalization(), { normalization: DefaultFilterPreset.DSPXNormalization }],
        ["dspx.setEcho", (fm) => fm.dspx.setEcho({ echoLength: 0.5, decay: 0 }), { echo: { echoLength: 0.5, decay: 0 } }],
        ["plugin.setEcho", (fm) => fm.plugin.setEcho(), { [FilterPlugin]: { echo: DefaultFilterPreset.PluginEcho } }],
        ["plugin.setReverb", (fm) => fm.plugin.setReverb({ delays: [1] }), { [FilterPlugin]: { reverb: { delays: [1], gains: [] } } }],
    ])("%s writes where its plugin reads it", async (_, apply, expected) => {
        const { fm, sent } = withPlugins();
        await apply(fm);

        expect(sent()).toEqual({ pluginFilters: expected });
    });

    it("refuse what the node or Lavalink does not have", async () => {
        const { fm } = setup(["volume"]);

        await expect(fm.setNightcore()).rejects.toThrow();
        await expect(fm.dspx.setLowPass()).rejects.toThrow();
        await expect(fm.setVolume(6)).rejects.toThrow(PlayerError);
        await expect(fm.setAudioOutput("loud" as never)).rejects.toThrow(PlayerError);
        for (const band of [-1, 15, 1.5]) await expect(fm.setEQBand({ band, gain: 0.1 })).rejects.toThrow("between 0 and 14");
    });

    it.each([
        ["no plugins", []],
        ["only the plugin with another echo", [DspxPlugin]],
    ])("refuse a filter of a plugin on a node with %s, and send nothing", async (_, plugins) => {
        const { node, fm } = setup(AllFilters, plugins);

        await expect(fm.plugin.setEcho()).rejects.toThrow(NodeError);
        await expect(fm.plugin.setReverb()).rejects.toThrow(NodeError);
        expect(fm.data).toEqual({});
        expect(node.updatePlayer).not.toHaveBeenCalled();
    });

    it("setEQBand sends only the bands that were set, and clearEQBands removes them", async () => {
        const { fm, sent } = setup();
        await fm.setEQBand({ band: 3, gain: 0.2 });
        await fm.setEQBand({ band: 1, gain: -0.1 });

        expect(sent().equalizer).toEqual([
            { band: 1, gain: -0.1 },
            { band: 3, gain: 0.2 },
        ]);

        await fm.clearEQBands();
        expect(sent()).toEqual({});
    });

    it("change one part of the timescale at a time, and tell the presets apart", async () => {
        const { fm, sent } = setup();
        await fm.setSpeed(1.5);
        await fm.setPitch(0.9);
        await fm.setRate(1.1);

        expect(sent()).toEqual({ timescale: { speed: 1.5, pitch: 0.9, rate: 1.1 } });
        expect([fm.isNightcore(), fm.isVaporwave(), fm.isCustomTimescale()]).toEqual([false, false, true]);

        await fm.setNightcore();
        expect([fm.isNightcore(), fm.isVaporwave(), fm.isCustomTimescale()]).toEqual([true, false, false]);

        await fm.setVaporwave();
        expect([fm.isNightcore(), fm.isVaporwave(), fm.isCustomTimescale()]).toEqual([false, true, false]);
    });

    it("read the audio output back", async () => {
        const { fm } = setup();
        expect(fm.audioOutput).toBe(AudioOutput.Stereo);

        for (const output of Object.values(AudioOutput)) {
            await fm.setAudioOutput(output);
            expect(fm.audioOutput).toBe(output);
        }
    });
});

describe("the active filters", () => {
    it("are the ones that are set, whatever their values", async () => {
        const { fm, sent } = setup();
        await fm.apply();
        expect(sent()).toEqual({});

        await fm.setVolume(1);
        await fm.setKaraoke({ level: 0 });

        const karaoke = { level: 0, monoLevel: 0, filterBand: 0, filterWidth: 0 };
        expect(sent()).toEqual({ volume: 1, karaoke });
        expect(fm.get(FilterType.Karaoke)).toEqual(karaoke);
        expect(fm.getEnabled().sort()).toEqual(["karaoke", "volume"]);
        expect(fm.isEnabled(FilterType.Timescale)).toBe(false);
    });

    it("go away with clear() and reset()", async () => {
        const { fm, sent } = setup();
        await fm.setNightcore();
        await fm.setKaraoke();
        await fm.clear(FilterType.Karaoke);

        expect(sent()).toEqual({ timescale: DefaultFilterPreset.Nightcore });
        expect(fm.get(FilterType.Karaoke)).toBeUndefined();

        await fm.reset();
        expect(sent()).toEqual({});
    });

    it("belong to one player", async () => {
        const { manager, fm } = withPlugins();
        const other = createRealPlayer(manager, { guildId: "other" });
        await fm.dspx.setEcho();

        expect(other.filterManager.data).toEqual({});
    });
});

describe("a filter that is not registered", () => {
    it.each<[string, Parameters<FilterManagerStructure["set"]>[2], Record<string, unknown>]>([
        ["pluginFilters", {}, { pluginFilters: { boost: { gain: 2 } } }],
        ["the plugin it names", { plugin: "fork" }, { pluginFilters: { fork: { boost: { gain: 2 } } } }],
        ["the top level", { top: true }, { boost: { gain: 2 } }],
    ])("goes to %s, and is read and cleared there", async (_, options, expected) => {
        const { fm, sent } = setup();
        await fm.setVolume(2);
        await fm.set("boost", { gain: 2 }, options);

        expect(sent()).toEqual({ volume: 2, ...expected });
        expect(fm.get("boost", options)).toEqual({ gain: 2 });
        expect(fm.isEnabled("boost", { plugin: "another" })).toBe(false);

        await fm.clear("boost", options);
        expect(sent()).toEqual({ volume: 2 });
        expect(fm.data.pluginFilters).toBeUndefined();
    });

    it("is only checked against the node with validate: true", async () => {
        const { fm, sent } = setup([...CoreFilters, "advertised"]);
        await fm.set("ghost", { gain: 2 });
        await expect(fm.set("ghost", { gain: 2 }, { validate: true })).rejects.toThrow(PlayerError);

        await fm.set("advertised", { gain: 1 }, { top: true, validate: true });
        expect(sent()).toHaveProperty("advertised");
    });

    it("cannot go to two places", async () => {
        const { fm } = setup();
        await expect(fm.set("x", {}, { plugin: true, top: true })).rejects.toThrow(PlayerError);
    });

    it("can take the place of a registered one", async () => {
        const { fm, sent } = withPlugins();
        await fm.set(FilterType.Echo, { delay: 4, decay: 0.8 }, { top: true });

        expect(sent()).toEqual({ echo: { delay: 4, decay: 0.8 } });
    });

    // NodeLink has an echo of its own there, without the plugin.
    it("can take the place of one whose plugin the node does not have", async () => {
        const { fm, sent } = setup([...CoreFilters, "echo"]);
        await fm.set(FilterType.Echo, { delay: 4, decay: 0.8 }, { top: true, validate: true });

        expect(sent()).toEqual({ echo: { delay: 4, decay: 0.8 } });
    });
});

describe("filters the node cannot use", () => {
    it("are kept but not sent, like after a move", async () => {
        const { fm, sent } = setup([...CoreFilters.filter((name) => name !== "timescale"), "echo"], [DspxPlugin]);
        await fm.set(FilterType.Timescale, { speed: 1.2 }, { validate: false });
        fm.data.pluginFilters = { echo: { decay: 0.5 }, [FilterPlugin]: { echo: { delay: 4 } } };
        await fm.apply();

        expect(fm.data.timescale).toEqual({ speed: 1.2 });
        expect(sent()).toEqual({ pluginFilters: { echo: { decay: 0.5 } } });
    });

    it("are not known until the node reports its info", async () => {
        const { node, fm, sent } = setup();
        node.info = null;
        fm.data.rotation = { rotationHz: 0.2 };
        await fm.apply();

        expect(sent()).toEqual({ rotation: { rotationHz: 0.2 } });
    });
});
