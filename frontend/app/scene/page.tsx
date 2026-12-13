import type { Metadata } from "next";
import BlockScene from "../../components/landing/BlockScene";
import styles from "./scene.module.css";

export const metadata: Metadata = { title: "Vxfy - block scene" };

export default function ScenePage() {
  return (
    <div className={styles.wrap}>
      <BlockScene className={styles.canvas} />
      <p className={styles.hint}>Move the cursor over the blocks</p>
    </div>
  );
}
