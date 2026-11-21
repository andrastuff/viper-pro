# Viper Pro

Autonomous Engineering & Simulation Agent Host.

For the full architectural blueprint, competitive comparison vs Hermes, and implementation checklist, see [PLAN.md](PLAN.md).

## Quick Overview

- **Engine Core**: `@devduluin/viper-engine` (durable state machine, context budgeting, PostgreSQL checkpoints).
- **Domain**: Autonomous developer, sandboxed OS commands, Python simulation kernel, and deep tool use.
- **Database**: Dedicated PostgreSQL database (`viper_pro`).

## Implementation Checklist

The implementation checklist for upcoming agents and developers is documented in [PLAN.md](PLAN.md#4-phased-implementation-roadmap--checklist).
