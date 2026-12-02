"""Phase 9 pipeline additions: description links of scripted abilities and weapon imbue enchantments."""
import unittest

from ._fixtures import build_dir, load, needs_raw


@needs_raw
class TestPhase9(unittest.TestCase):
    def setUp(self):
        self.d = build_dir()
        self.sp = {s["id"]: s for s in load(self.d, "spells.json")["spells"]}

    def test_scripted_heal_links(self):
        # Holy Shock r4 (DUMMY) -> 25902 damage (348, 0.429) and 25903 heal (320, 0.429)
        self.assertEqual(self.sp[20930]["links"], [25902, 25903])
        self.assertEqual([(e["effect"], e["base"]) for e in self.sp[25903]["effects"]], [(10, 320)])
        self.assertEqual([(e["effect"], e["base"]) for e in self.sp[25902]["effects"]], [(2, 348)])
        # Penance r4 -> damage 1316993, heal 1316991 (425, 0.19), channel timing 402261 (2 s, 1 s ticks)
        self.assertEqual(self.sp[1316995]["links"], [1316993, 1316991, 402261])
        self.assertEqual(self.sp[402261]["duration"]["ms"], 2000)
        # Light's Vigil r3 -> aura 1311597, party heal 1311596 (704, 0.143, target 132)
        self.assertEqual(self.sp[1311595]["links"], [1311597, 1311596])
        self.assertIn("triggered", self.sp[25903]["sources"])
        pri = {s["id"] for s in load(self.d, "spells/priest.json")["spells"]}
        self.assertTrue({1316991, 1316993, 402261} <= pri)

    def test_unscripted_abilities_follow_same_name_only(self):
        # Power Word: Shield names Weakened Soul (another name): not a link
        self.assertNotIn("links", self.sp[10901])

    def test_weapon_imbues(self):
        wf = self.sp[16362]
        self.assertEqual(wf["links"], [16361])
        self.assertEqual(wf["enchant"], {"id": 1669, "spells": [{"type": 3, "spell": 439431, "points": 20}]})
        self.assertEqual(self.sp[439431]["proc"]["chance"], 20)
        self.assertEqual(self.sp[439431]["proc"]["categoryRecoveryMs"], 1500)
        self.assertEqual([(e["aura"], e["base"]) for e in self.sp[16361]["effects"]], [(99, 333), (0, 2)])
        self.assertEqual(self.sp[16316]["enchant"]["spells"], [{"type": 3, "spell": 16313, "points": 0}])
        self.assertEqual(self.sp[16342]["links"], [16344, 10444])
        self.assertEqual(self.sp[16356]["enchant"]["spells"], [{"type": 1, "spell": 16353, "points": 0}])
        self.assertEqual(load(self.d, "manifest.json")["pipelineVersion"], 5)


if __name__ == "__main__":
    unittest.main()
