### 1. Orchestrator–Workers Architecture (Hierarchical)

```mermaid
flowchart TD
    Orch[Lead Orchestrator] -->|Sub-task 1| W1[Worker A]
    Orch -->|Sub-task 2| W2[Worker B]
    Orch -->|Sub-task 3| W3[Worker C]
    W1 -.->|Result| Orch
    W2 -.->|Result| Orch
    W3 -.->|Result| Orch
```
* **Control Flow**: Centralised / Top-Down dispatch and aggregation.
* **Interface**: Vertical task assignment and result reporting (via task ledgers, MCP, or A2A).
* **Key Benefit**: Predictable execution tracking, centralized state, and clear task division.

---

### 2. Gated / Continuous Verification Architecture

```mermaid
flowchart LR
    Gen[Generator Agent] --> Code[Draft Artifact]
    Code --> Gate{Decision Gate<br/>Score >= 0.70?}
    Gate -->|Pass| Next[Deploy / Next Phase]
    Gate -->|"Remediate (Iter <= 5)"| Gen
    Gate -->|"Fail / Escalate"| Human[Human Review]
```
* **Control Flow**: Conditional validation loop with a hard iteration cap (e.g. \\(\le 5\\)).
* **Interface**: Metric-driven gating combining deterministic scores (SAST/OPA) and LLM analysis.
* **Key Benefit**: Stops iterative security degradation and prevents regressions.

---

### 3. Planner–Worker Architecture (Context-Bounded Decomposition)

```mermaid
flowchart TD
    Planner[Planner Agent] -->|Root Goal 1| W1[Worker A: Auth Paths]
    Planner -->|Root Goal 2| W2[Worker B: Data Exfil]
    W1 --> T1[Hierarchical Tree 1<br/>AND / OR / LEAF]
    W2 --> T2[Hierarchical Tree 2<br/>AND / OR / LEAF]
```
* **Control Flow**: Two-phase hierarchical decomposition.
* **Interface**: High-level root objectives partitioned to parallel isolated sub-workers.
* **Key Benefit**: Prevents context saturation and combinatorial explosion in complex tree searches.

---

### 4. Role-Specialized, Artifact-Only Staged Pipeline

```mermaid
flowchart LR
    P[Planner] -->|Functional Plan Schema| SA[Security Advisor]
    SA -->|Actionable Guidelines| CG[Code Generator]
    CG -->|Candidate Code Diff| R[Reviewer]
    R -->|Audit Report| Done([Final Output])
```
* **Control Flow**: Staged sequential progression across role-bounded agents.
* **Interface**: Strict, compact schemas (no shared chat history/dialogue).
* **Key Benefit**: Cuts token consumption by ~84% and eliminates role drift and context bloat.

---

### 5. Swarm / Decentralized (Peer-to-Peer) Architecture

```mermaid
flowchart LR
    A1[Peer Agent 1] <-->|Direct Handoff| A2[Peer Agent 2]
    A2 <-->|Direct Handoff| A3[Peer Agent 3]
    A3 <-->|Shared Blackboard| A1
```
* **Control Flow**: Decentralised, dynamic peer handoffs without a master orchestrator.
* **Interface**: Direct execution handoffs or publish/subscribe message boards.
* **Key Benefit**: High flexibility, fault resilience, and dynamic problem exploration.

---

### 6. Debate / Multi-Agent Consensus Architecture

```mermaid
flowchart TD
    Gen[Generator / Red Team] -->|Proposes Exploit/Hypothesis| Arena((Debate Arena))
    Crit[Critic / Blue Team] -->|Challenges & Flags Flaws| Arena
    Arena --> Judge{Consensus Judge}
    Judge -->|Agreed Verdict| Result([Final Classification])
    Judge -.->|Unresolved Disagreement| Arena
```
* **Control Flow**: Multi-turn adversarial or collaborative deliberation.
* **Interface**: Multi-agent challenge rounds and voting rubrics.
* **Key Benefit**: Minimizes false positives and catches subtle, deceptive edge cases.

---

### 7. Hybrid Neuro-Symbolic Architecture (LLM + Deterministic Harness)

```mermaid
flowchart LR
    LLM[LLM Brain<br/>Planner & Reasoner] -->|Synthesizes Code / Policy| Tool[Deterministic Harness<br/>Compiler / SAST / OPA]
    Tool -->|Execution Logs / AST / Diffs| LLM
    Tool -->|Verified Passing Run| Out([Verified Artifact])
```
* **Control Flow**: Tightly coupled hypothesis–execution–observation loop.
* **Interface**: Environment execution signals, compiler errors, and AST-level diffs.
* **Key Benefit**: Replaces probabilistic hallucinations with mathematically grounded, verifiable execution.

---

### Architecture Comparison Summary

| Architecture | Control Topology | Primary Communication Mechanism | Core Strength | Key Trade-off / Risk |
| :--- | :--- | :--- | :--- | :--- |
| **Orchestrator–Workers** | Centralised Top-Down | Vertical dispatch & aggregation | Central state and deterministic milestone tracking | Orchestrator represents a single point of failure and bottleneck |
| **Gated Verification** | Conditional Loop | Objective scoring formulas (rule + LLM + trend) | Halts code degradation and blocks regressions | Latency overhead; requires careful metric calibration |
| **Planner–Workers** | Two-phase Hierarchy | Partitioned root objectives to parallel workers | Deep search without context saturation | Additional coordination cost for simple tasks |
| **Artifact-Only Pipeline** | Staged Sequential | Structured schemas (WHAT/WHY/HOW) | ~84% token savings; preserves role boundaries | Inflexible schemas; less room for open-ended conversation |
| **Swarm (P2P)** | Decentralised | Direct control handoffs & pub/sub boards | Adapts dynamically to open-ended, fluid tasks | Susceptible to runaway loops, deadlocks, and drifting |
| **Debate / Consensus** | Competitive / Deliberative | Multi-turn debate and consensus scoring | Drastically filters false alarms and hallucinations | Multiplies inference cost and execution latency per task |
| **Neuro-Symbolic** | Tool-Execution Loop | Standard I/O, exit codes, and stack traces | Guarantees syntax validity and grounded correctness | Completely dependent on external tool harnesses and compilers |