#!/usr/bin/env node
/**
 * The e2e queue's switches (see scripts/e2eQueue.mjs).
 *
 * Usage:  node scripts/e2e-queue.mjs status|pause|resume
 *   status  the holder, the runs waiting, and whether the queue is paused
 *   pause   no new run starts; the run in progress finishes
 *   resume  the queue moves again
 */
import { pauseQueue, queueStatus, resumeQueue } from "./e2eQueue.mjs";

const command = process.argv[2];

if (command === "status") {
  console.log(queueStatus());
} else if (command === "pause") {
  pauseQueue();
  console.log("e2e queue: paused. The run in progress finishes; no new run starts until `npm run e2e:resume`.");
} else if (command === "resume") {
  resumeQueue();
  console.log("e2e queue: resumed.");
} else {
  console.error("Usage: node scripts/e2e-queue.mjs status|pause|resume");
  process.exit(2);
}
