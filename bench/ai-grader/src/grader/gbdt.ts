/**
 * Minimal LightGBM inference from `booster.dump_model()` JSON.
 * Numerical splits only (the grader has no categorical features).
 * ~60 lines, no dependencies: runs in Lambda and in the browser.
 */

interface LeafNode {
  leaf_value: number;
}
interface SplitNode {
  split_feature: number;
  threshold: number;
  decision_type: string;
  default_left: boolean;
  missing_type: "None" | "Zero" | "NaN";
  left_child: TreeNode;
  right_child: TreeNode;
}
type TreeNode = LeafNode | SplitNode;

export interface LightGBMDump {
  num_class: number;
  num_tree_per_iteration: number;
  feature_names: string[];
  objective: string;
  tree_info: Array<{ tree_structure: TreeNode }>;
  /** Added by our exporter: class names in label-index order. */
  class_names?: string[];
}

const K_ZERO = 1e-35;

function goLeft(node: SplitNode, value: number): boolean {
  if (node.decision_type !== "<=") throw new Error(`Unsupported decision_type ${node.decision_type}`);
  if (node.missing_type === "NaN" && Number.isNaN(value)) return node.default_left;
  if (node.missing_type === "Zero" && (Number.isNaN(value) || Math.abs(value) <= K_ZERO)) return node.default_left;
  const v = Number.isNaN(value) ? 0 : value;
  return v <= node.threshold;
}

function scoreTree(node: TreeNode, x: number[]): number {
  let n = node;
  while (!("leaf_value" in n)) n = goLeft(n, x[n.split_feature]) ? n.left_child : n.right_child;
  return n.leaf_value;
}

export class GBDTModel {
  constructor(readonly dump: LightGBMDump) {
    if (!dump.objective.startsWith("multiclass")) throw new Error("Expected a multiclass LightGBM model");
  }
  get featureNames(): string[] {
    return this.dump.feature_names;
  }
  rawScores(x: number[]): number[] {
    const k = this.dump.num_tree_per_iteration;
    const raw = new Array<number>(k).fill(0);
    this.dump.tree_info.forEach((t, i) => {
      raw[i % k] += scoreTree(t.tree_structure, x);
    });
    return raw;
  }
  predictProba(x: number[]): number[] {
    const raw = this.rawScores(x);
    const m = Math.max(...raw);
    const e = raw.map((r) => Math.exp(r - m));
    const z = e.reduce((a, b) => a + b, 0);
    return e.map((v) => v / z);
  }
}
