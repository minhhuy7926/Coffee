# BrewPOS prompt index - seven phases, 33 owner-gated steps

| Phase | Scope | Entry prompt | Step files |
|---|---|---|---|
| 0 | Environment + foundation | [PHASE_0.md](PHASE_0.md) | BP-00 to BP-02 |
| 1 | POS user interface | [PHASE_1.md](PHASE_1.md) | BP-03 to BP-07 |
| 2 | Offline + finance | [PHASE_2.md](PHASE_2.md) | BP-08 to BP-15 |
| 3 | Cloudflare + sync | [PHASE_3.md](PHASE_3.md) | BP-16 to BP-20 |
| 4 | Admin web | [PHASE_4.md](PHASE_4.md) | BP-21 to BP-26 |
| 5 | Backup + restore | [PHASE_5.md](PHASE_5.md) | BP-27 to BP-29 |
| 6 | Security + pilot | [PHASE_6.md](PHASE_6.md) | BP-30 to BP-32 |

A phase entry prompt starts ONLY its first BP. For each later BP, use its exact file `steps/BP-NN.md` and explicit owner command `BAT DAU BP-NN`. Never run a stage's full sequence automatically.
