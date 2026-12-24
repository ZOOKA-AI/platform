"use client";

import Image from "next/image";
import { useEffect, useState } from "react";

import { cn } from "@/lib/utils";

/**
 * The agent's face in the chat: the floating ghost from the owner's reference
 * clip (1000412662, 2 Dec 2026), cut out per frame so it sits on any surface,
 * with "ZOOKA AGENT" on the sheet under its face.
 *
 * The still frame is what renders first and what stays for anyone who prefers
 * reduced motion or is on a metered connection. The animated version is a
 * progressive upgrade: it never loads unless the browser allows motion and the
 * connection is not save-data or 2G/3G, and it never blocks the first paint.
 * It is decorative, so it is hidden from assistive technology; the message
 * already says who is speaking.
 */
export function ZookaAgentAvatar({
  size = 32,
  animated = true,
  className,
}: {
  size?: number;
  /** Set false for dense lists where motion would be noise. */
  animated?: boolean;
  className?: string;
}) {
  const [motionOk, setMotionOk] = useState(false);

  useEffect(() => {
    if (!animated) {
      return;
    }
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const connection = (
      navigator as Navigator & {
        connection?: { saveData?: boolean; effectiveType?: string };
      }
    ).connection;
    const metered =
      connection?.saveData === true ||
      connection?.effectiveType === "slow-2g" ||
      connection?.effectiveType === "2g" ||
      connection?.effectiveType === "3g";
    const decide = () => setMotionOk(!query.matches && !metered);
    decide();
    query.addEventListener("change", decide);
    return () => query.removeEventListener("change", decide);
  }, [animated]);

  return (
    <span
      aria-hidden="true"
      className={cn(
        "relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full",
        "bg-[radial-gradient(circle_at_50%_30%,rgba(125,41,254,0.35),rgba(13,19,36,0.9)_70%)]",
        "ring-1 ring-[rgba(169,155,226,0.35)]",
        // While the agent works it floats up and down; never under reduced motion.
        motionOk && "zk-agent-bob",
        className
      )}
      style={{ height: size, width: size }}
    >
      <Image
        alt=""
        className="size-full object-contain p-[6%]"
        decoding="async"
        height={size}
        loading="eager"
        src={motionOk ? "/agent/ghost-anim.webp" : "/agent/ghost-still.webp"}
        unoptimized
        width={size}
      />
    </span>
  );
}
