import { DebugLevels } from "../../types/Manager";
import type { NodeStructure } from "../../types/Structures";

/**
 * Test the node after the delay, again and again until it answers.
 * @param {NodeBreaker} this The breaker of the node.
 * @returns {void}
 */
function scheduleTest(this: NodeBreaker): void {
    this.timer = setTimeout(async (): Promise<void> => {
        const works: boolean = await this.node.rest.route.info.get().then(
            (): boolean => true,
            (): boolean => false,
        );

        // The breaker was reset while the node was tested.
        if (!this.isOpen) return;
        if (!works) return scheduleTest.call(this);

        this.reset();
        this.node.nodeManager.manager.debug(DebugLevels.Node, `[Node] -> [Breaker] The node: ${this.node.id} works again.`);
    }, this.node.nodeManager.manager.options.nodeOptions.breaker.delay);
}

/**
 * Class that keeps a failing node from being chosen until it answers again.
 * @class NodeBreaker
 */
export class NodeBreaker {
    /**
     * The node to watch.
     * @type {NodeStructure}
     * @readonly
     */
    readonly node: NodeStructure;

    /**
     * The failures since the last request that worked.
     * @type {number}
     */
    public failures: number = 0;

    /**
     * The timer of the next test request, only while the node is avoided.
     * @type {NodeJS.Timeout | null}
     */
    public timer: NodeJS.Timeout | null = null;

    /**
     *
     * Create a breaker for a node.
     * @param {NodeStructure} node The node to watch.
     */
    constructor(node: NodeStructure) {
        this.node = node;
    }

    /**
     * Whether the node is being avoided.
     * @type {boolean}
     */
    public get isOpen(): boolean {
        return this.timer !== null;
    }

    /**
     * Count a failure of the node, and avoid it when there were too many.
     * @returns {void}
     */
    public fail(): void {
        const { maxAmount } = this.node.nodeManager.manager.options.nodeOptions.breaker;
        if (!maxAmount || this.isOpen || ++this.failures < maxAmount) return;

        scheduleTest.call(this);

        this.node.nodeManager.manager.debug(DebugLevels.Node, `[Node] -> [Breaker] Avoiding the node: ${this.node.id}, it keeps failing.`);
    }

    /**
     * Start counting again after a request that worked.
     * @returns {void}
     */
    public succeed(): void {
        this.failures = 0;
    }

    /**
     * Use the node again and stop testing it.
     * @returns {void}
     */
    public reset(): void {
        if (this.timer) clearTimeout(this.timer);

        this.timer = null;
        this.failures = 0;
    }
}
