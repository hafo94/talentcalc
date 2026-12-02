import type { ManaModel } from "@/engine/rotation";
import type { LevelingView } from "@/state/derived";
import { fmtDec1, fmtInt, fmtPct } from "@/ui/stats/format";

/** Phase 8: one line on the mana model (shared with the Damage panel). */
export function manaText(m: ManaModel, throughput: "DPS" | "HPS"): string {
  const regen = `${fmtDec1(m.regenCasting)} regenerated while casting (${fmtDec1(m.regenIdle)} outside the five-second rule)`;
  const spent = `Mana: ${fmtDec1(m.spent)} per second spent${m.returned > 0 ? `, ${fmtDec1(m.returned)} returned` : ""}, ${regen}`;
  if (m.oomSeconds === null) return `${spent}; never runs out of mana`;
  const sus = throughput === "DPS" ? m.sustainableDps : m.sustainableHps;
  return `${spent}; out of mana after ${fmtInt(m.oomSeconds)} s, then ${fmtPct(m.sustainable * 100)} of the time: ${fmtDec1(sus)} sustainable ${throughput}`;
}

/** Phase 8: the rows of a leveling estimate (shared with the Compare panel). */
export function levelingRows(v: LevelingView): { id: string; label: string; value: string; num: number }[] {
  const r = v.result;
  if (!r) return [];
  return [
    { id: "ttk", label: "Time to kill", value: `${fmtDec1(r.ttk)} s`, num: r.ttk },
    {
      id: "mana",
      label: "Mana per kill",
      value: r.manaPerKill === null ? "–" : fmtInt(r.manaPerKill),
      num: r.manaPerKill ?? 0,
    },
    {
      id: "bar",
      label: "Kills per full mana bar",
      value: r.killsPerBar === null ? "no limit" : fmtDec1(r.killsPerBar),
      num: r.killsPerBar ?? 0,
    },
    {
      id: "taken",
      label: "Damage taken per kill",
      value: `${fmtInt(r.damageTakenPerKill)} (armor ${fmtPct(r.armorReduction)})`,
      num: r.damageTakenPerKill,
    },
    ...(r.selfHeal
      ? [
          {
            id: "healing",
            label: `${r.selfHeal.name} after each kill`,
            value: `${fmtDec1(r.selfHeal.casts)} casts, ${fmtInt(r.selfHeal.mana)} mana, ${fmtDec1(r.selfHeal.seconds)} s`,
            num: r.selfHeal.seconds,
          },
        ]
      : []),
    { id: "eat", label: "Eating per kill", value: `${fmtDec1(r.eatSec)} s`, num: r.eatSec },
    { id: "drink", label: "Drinking per kill", value: `${fmtDec1(r.drinkSec)} s`, num: r.drinkSec },
    { id: "downtime", label: "Downtime per kill", value: `${fmtDec1(r.downtimeSec)} s`, num: r.downtimeSec },
    { id: "kph", label: "Kills per hour", value: fmtDec1(r.killsPerHour), num: r.killsPerHour },
  ];
}
