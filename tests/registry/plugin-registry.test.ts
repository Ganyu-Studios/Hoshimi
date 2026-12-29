import { beforeEach, describe, expect, it, vi } from "vitest";
import { NodeError } from "../../src/classes/Errors";
import { PluginCapabilities, PluginRegistry } from "../../src/registry/PluginRegistry";
import { EventNames } from "../../src/types/Manager";
import { PluginNames } from "../../src/types/Node";
import { createRealManager, createRealNode } from "../helpers";

const { Lyrics, ExtraSources, Filters, Dspx } = PluginCapabilities;

// Read before any test changes the registry.
const builtins = Object.fromEntries(Object.values(PluginCapabilities).map((name) => [name, PluginRegistry.getPluginsFor(name)]));

beforeEach(() => {
    PluginRegistry.clear();
    PluginRegistry.register({ capability: Lyrics, name: PluginNames.LavaLyrics });
});

describe("PluginRegistry", () => {
    it("knows the plugins of each capability", () => {
        expect(builtins).toEqual({
            [Lyrics]: [PluginNames.LavaLyrics, PluginNames.JavaLyrics, PluginNames.LavaSrc],
            [ExtraSources]: [PluginNames.LavaSrc, PluginNames.Jiosaavn],
            [Filters]: [PluginNames.FilterPlugin],
            [Dspx]: [PluginNames.LavaDspx],
            [PluginCapabilities.SponsorBlock]: [PluginNames.SponsorBlock],
            [PluginCapabilities.Youtube]: [PluginNames.Youtube],
            [PluginCapabilities.Search]: [PluginNames.LavaSearch],
        });
    });

    it("registers one or many plugins, skipping empty names", () => {
        const one = { capability: Lyrics, name: "one" };
        const two = { capability: ExtraSources, name: "two" };

        expect(PluginRegistry.register(one, two)).toEqual(["one", "two"]);
        expect(PluginRegistry.register([one, two])).toEqual(["one", "two"]);
        expect(PluginRegistry.register({ capability: "", name: "x" }, { capability: Lyrics, name: "  " })).toEqual([]);

        expect(PluginRegistry.getPluginsFor(Lyrics)).toEqual([PluginNames.LavaLyrics, "one"]);
        expect(PluginRegistry.getPlugins()).toEqual([PluginNames.LavaLyrics, "one", "two"]);
    });

    it("ignores the case of the names, but keeps it", () => {
        PluginRegistry.register({ capability: "Custom", name: "My-Fork" });

        expect(PluginRegistry.hasCapability([{ name: "MY-FORK" }], "custom")).toBe(true);
        expect(PluginRegistry.getPlugins()).toContain("My-Fork");
    });

    it("only finds a capability in the plugins that provide it", () => {
        const installed = [{ name: "other" }, { name: PluginNames.LavaLyrics }];

        expect(PluginRegistry.hasCapability(installed, Lyrics)).toBe(true);
        expect(PluginRegistry.hasCapability([{ name: "other" }], Lyrics)).toBe(false);
        expect(PluginRegistry.hasCapability(installed, "ghost")).toBe(false);
    });

    it("unregisters a plugin from one capability, or from all", () => {
        PluginRegistry.register({ capability: Lyrics, name: "fork" }, { capability: ExtraSources, name: "fork" });
        expect(PluginRegistry.getCapabilitiesOf("fork").sort()).toEqual([ExtraSources, Lyrics].sort());

        PluginRegistry.unregister("fork", Lyrics);
        expect(PluginRegistry.getCapabilitiesOf("fork")).toEqual([ExtraSources]);

        PluginRegistry.unregister("fork");
        PluginRegistry.unregister("ghost");
        expect(PluginRegistry.getCapabilitiesOf("fork")).toEqual([]);
        expect(PluginRegistry.getPlugins()).toEqual([PluginNames.LavaLyrics]);

        PluginRegistry.unregister(PluginNames.LavaLyrics, Lyrics);
        expect(PluginRegistry.getPlugins()).toEqual([]);
    });

    it("skips and restores the validation of everything or of some capabilities", () => {
        const skipped = () => [
            PluginRegistry.isValidationSkipped(),
            ...[Lyrics, Dspx].map((name) => PluginRegistry.isValidationSkipped(name)),
        ];

        PluginRegistry.skipValidation(Lyrics);
        expect(skipped()).toEqual([false, true, false]);

        PluginRegistry.skipValidation([Lyrics, Dspx]);
        PluginRegistry.restoreValidation(Lyrics);
        expect(skipped()).toEqual([false, false, true]);

        PluginRegistry.skipValidation(true);
        expect(skipped()).toEqual([true, true, true]);

        PluginRegistry.restoreValidation();
        expect(skipped()).toEqual([false, false, false]);
    });
});

describe("PluginRegistry.validate", () => {
    /** Validate a node with LavaLyrics only. */
    const validate = (options: Partial<Parameters<typeof PluginRegistry.validate>[0]>, info: object | null = {}) => {
        const manager = createRealManager();
        const node = createRealNode(manager);
        node.info = null;
        if (info) node.info = { plugins: [{ name: PluginNames.LavaLyrics }], filters: [], isNodelink: false, ...info } as never;

        const debug = vi.fn();
        manager.on(EventNames.Debug, debug);
        PluginRegistry.validate({ node, ...options });

        return debug.mock.calls.length > 0;
    };

    it("needs every required capability, and one of any", () => {
        validate({});
        validate({ required: [Lyrics] });
        validate({ any: [Filters, Lyrics] });

        expect(() => validate({ required: [Lyrics, Filters] })).toThrow(NodeError);
        expect(() => validate({ any: [Filters, Dspx] })).toThrow(NodeError);
    });

    it("needs a node that is ready", () => {
        expect(() => validate({ required: [Lyrics] }, null)).toThrow(NodeError);
    });

    it("lets NodeLink through, and says so", () => {
        expect(validate({ required: [Filters] }, { plugins: [], isNodelink: true })).toBe(true);
    });

    it("only checks what is not skipped", () => {
        PluginRegistry.skipValidation(Filters);
        validate({ required: [Filters, Lyrics] });
        expect(validate({ required: [Filters] })).toBe(true);
        expect(() => validate({ required: [Filters, Dspx] })).toThrow(NodeError);

        PluginRegistry.skipValidation(true);
        expect(validate({ required: [Filters, Dspx] })).toBe(true);
    });
});
