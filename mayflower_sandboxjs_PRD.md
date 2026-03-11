# PRD — mayflower_sandboxjs
**Version:** 1.0  
**Datum:** 2026-03-10  
**Status:** Draft zur Umsetzung  
**Zielprodukt:** `mayflower_sandboxjs` / vorgeschlagenes npm-Paket `@mayflower/mayflower-sandboxjs`

## 1. Executive Summary

`mayflower_sandboxjs` ist ein browser-natives Sandbox-Backend für DeepAgents JS. Das Produkt soll **kein 1:1-Port** von `mayflower_sandbox` sein, sondern eine **robuste, in modernen Browsern lauffähige Implementierung des DeepAgents-Sandbox-Backends**. Kernanforderung ist eine einzelne Sandbox-Instanz, die:

1. das DeepAgents-Interface vollständig erfüllt,
2. Shell-Kommandos in einer WASM-Laufzeit ausführt,
3. Python in Pyodide/WASM ausführt,
4. einen **gemeinsamen Workspace** für Shell und Python bereitstellt,
5. von `deepagentsjs` direkt als `backend` verwendet werden kann.

Die wichtigste Produktentscheidung lautet:

**V1 optimiert auf Interface-Kompatibilität und praktische Nutzbarkeit in DeepAgents, nicht auf Feature-Parität mit dem Python-Projekt `mayflower_sandbox`.**

Das bedeutet konkret:
- V1 implementiert das **DeepAgents `SandboxBackendProtocol` vollständig**.
- V1 baut bevorzugt auf `BaseSandbox` auf und implementiert minimal die drei Provider-Methoden `execute()`, `uploadFiles()` und `downloadFiles()`.
- V1 bietet einen **vereinten Browser-Workspace** für Shell und Python.
- V1 enthält **keine** Postgres-Abhängigkeit, **keine** Deno-Abhängigkeit und **keinen** Vollport der bestehenden Python- und Dokumentenhelper-Architektur.
- V1 priorisiert sichere Standardwerte: isolierte Worker, kein Host-Dateisystem, Netz standardmäßig deaktiviert, explizite Limits für CPU-Zeit, Output und Speicher.

## 2. Problem Statement

DeepAgents JS erwartet bei Sandboxes ein Backend, das Shell-Kommandos ausführen und Dateien in einem isolierten Workspace verwalten kann. Die offizielle Architektur von DeepAgents ist dabei absichtlich schlank: Ein Sandbox-Provider muss im Kern `execute()` bereitstellen; die restlichen Dateitools werden über `BaseSandbox` aus Shell-Skripten sowie Upload/Download aufgebaut.

Für den vorliegenden Use Case reicht ein serverseitiger oder Deno-basierter Executor jedoch nicht aus. Das gewünschte Ziel ist:

- **WASM-Ausführung direkt im Browser**
- **Python und Shell innerhalb derselben Browser-Sandbox**
- **Nutzung als DeepAgents-JS-Backend**
- **kein Remote-Service als Pflichtbestandteil**

Damit entsteht eine Produktlücke:
- `mayflower_sandbox` existiert bereits, ist aber auf eine Deno-/Postgres-Architektur ausgerichtet.
- DeepAgents JS hat ein klares Sandbox-Interface, aber kein offizielles Browser-WASM-Backend.
- Ein reines Python-WASM-Backend reicht nicht, weil DeepAgents ein echtes `execute(command)`-Modell verwendet.
- Ein reines Shell-WASM-Backend reicht nicht, wenn Agenten Python ausführen sollen.

## 3. Source Constraints, die das Produkt definieren

Die folgenden Punkte sind für das Produkt **normativ**:

### 3.1 DeepAgents-Sandbox-Vertrag
DeepAgents behandelt Sandboxes als Backends, die zusätzlich zum normalen Filesystem ein `execute`-Tool bereitstellen. Ein Sandbox-Backend gibt dem Agenten Dateitools plus `execute` für beliebige Shell-Kommandos. `BaseSandbox` baut `read`, `write`, `edit`, `ls`, `glob` und `grep` auf `execute()` auf; für neue Provider sollen im Kern nur `execute()` sowie Datei-Transfer-Methoden implementiert werden.  
Quelle: LangChain Sandboxes Docs; `sandbox.ts`; Beispiel `local-sandbox.ts`.  
Referenzen: R1, R2, R5

### 3.2 Minimale Provider-Pflichtmethoden
`BaseSandbox` fordert praktisch nur:
- `readonly id`
- `execute(command: string)`
- `uploadFiles(files: Array<[string, Uint8Array]>)`
- `downloadFiles(paths: string[])`

`ExecuteResponse` besteht aus:
- `output`
- `exitCode`
- `truncated`

Für Upload/Download sind standardisierte Fehlercodes vorgesehen:
- `file_not_found`
- `permission_denied`
- `is_directory`
- `invalid_path`  
Referenzen: R2, R3

### 3.3 Dateitools laufen über Shell-Kompatibilität
Die Standardimplementierung in `BaseSandbox` setzt für Dateitools auf POSIX-nahe Shell-Utilities wie `awk`, `grep`, `find`, `stat` und BusyBox-kompatible Fallbacks. Daraus folgt: Eine produktionsfähige Browser-Sandbox braucht nicht bloß einen Command-Router, sondern eine echte Shell-Ausführungsumgebung, die diese Werkzeuge bzw. deren Äquivalente zuverlässig bereitstellt.  
Referenzen: R2

### 3.4 Datei-Transfer ist eine zweite Ebene
DeepAgents unterscheidet explizit zwischen:
- **Agent-internen Dateitools** (`read_file`, `write_file`, `edit_file`, `ls`, `glob`, `grep`, `execute`)
- **Host↔Sandbox-Datei-Transfer** (`uploadFiles()`, `downloadFiles()`)

Diese Trennung muss im Produktdesign erhalten bleiben. `uploadFiles` und `downloadFiles` sind keine Agententools, sondern Anwendungs-APIs.  
Referenzen: R1

### 3.5 CompositeBackend zwingt auf eine vereinte Sandbox
`CompositeBackend.execute()` delegiert immer an das **Default-Backend**. Aus Produktperspektive heißt das: Wenn Shell und Python beide für Agentenaufrufe verfügbar sein sollen, dürfen sie nicht in zwei lose getrennte Backends zerfallen. Sie müssen innerhalb derselben Sandbox-Instanz koordiniert werden.  
Referenzen: R4

### 3.6 Bestehende Mayflower-Richtung
Das bestehende `mayflower_sandbox` kombiniert bereits Pyodide/WASM für Python und BusyBox/WASM für Shell, plus persistenten Workspace und optionale Statefulness. Diese Architektur belegt die technische Grundidee, ist aber derzeit um Deno/Postgres herum aufgebaut und deshalb nicht direkt das Zielprodukt.  
Referenzen: R6, R7, R8, R9

## 4. Produktvision

`mayflower_sandboxjs` soll der **kanonische browser-native DeepAgents-Sandbox-Provider** für lokale, eingebettete oder Edge-nahe Agenten-Workflows werden.

Die Zielerfahrung:

1. Entwickler installiert ein npm-Paket.
2. Eine Sandbox-Instanz wird im Browser erstellt.
3. Ein DeepAgent verwendet diese Sandbox direkt als `backend`.
4. Der Agent kann Dateien lesen/schreiben, Shell-Kommandos ausführen und Python verwenden.
5. Alle Vorgänge laufen isoliert in Browser-Workern auf WASM-Basis, ohne Deno und ohne Serverpflicht.
6. Die Sandbox kann optional persistent sein und Reloads überstehen.

## 5. Produktziele

## 5.1 Primäre Ziele
1. **Vollständige Implementierung des DeepAgents-Sandbox-Backends** für JavaScript/TypeScript im Browser.
2. **Shell + Python in WASM** innerhalb einer einzigen Sandbox-Instanz.
3. **Volle Kompatibilität mit DeepAgents JS** bei Nutzung als `backend`.
4. **Gemeinsamer Workspace** für Shell und Python.
5. **Sichere Defaults** mit begrenzten Ressourcen und deaktiviertem Netzwerk.
6. **DX-freundliche API** für Vite, Next.js Client Components, Plain ESM und andere moderne Bundler.

## 5.2 Sekundäre Ziele
1. Optionale Persistenz über Browser-Storage.
2. Optionale Python-Statefulness über mehrere `execute()`-Aufrufe.
3. Deterministische Fehlerabbildung für Upload/Download.
4. Gute Debuggability und Testbarkeit.
5. Erweiterbarkeit für spätere Dokumenten- und Skill-Features.

## 6. Nicht-Ziele für V1

V1 liefert **nicht**:

1. keinen 1:1-Port der Python-API von `mayflower_sandbox`,
2. keine Postgres-basierte Virtual Filesystem-Schicht,
3. keine Deno-Subprozesse,
4. keine vollständige Bash-Kompatibilität,
5. keine vollständige POSIX-Userland-Distribution,
6. keine automatische Unterstützung sämtlicher PyPI-Pakete,
7. keine 1:1-Übernahme der bestehenden Dokumentenhelper, MCP-Bindings oder Skills-Installationsmechanismen,
8. keine Garantie für unbegrenzte Langläuferjobs,
9. keine Node.js- oder Deno-Runtime-Unterstützung als Primärziel,
10. keinen hart garantierten Netz-Sandbox-Schutz gegen alle möglichen Browser-Exfiltrationspfade; stattdessen liefert V1 eine **bestmögliche Browser-Härtung**.

## 7. Zielnutzer und Kern-Use-Cases

### 7.1 Primäre Nutzer
- Entwickler, die DeepAgents JS im Browser einsetzen
- Produktteams, die lokale Agenten-Workspaces ohne Server-Sandbox benötigen
- UIs für Coding-, Analyse- und Automationsagenten
- Forschung/Prototyping mit clientseitiger Codeausführung

### 7.2 Kern-Use-Cases
1. Agent analysiert ein Repository im Browser, liest Dateien und führt Shell-Kommandos aus.
2. Agent schreibt Python-Skripte und startet sie per `python script.py`.
3. Agent erzeugt Artefakte im Workspace und die App zieht diese per `downloadFiles()` heraus.
4. App seedet Code und Testdaten per `uploadFiles()` vor Agentenstart.
5. Agent mischt Shell und Python innerhalb desselben Workspaces.
6. App verwendet Sandbox in `CompositeBackend`, wobei `mayflower_sandboxjs` das Default-Backend ist.

## 8. Produktprinzipien

1. **Interface First**  
   Kompatibilität mit DeepAgents hat Vorrang vor Architekturtreue zum Python-Projekt.

2. **Ein Workspace, eine Sandbox, ein Vertrag**  
   Shell, Python und Dateisystem müssen logisch eine Sandbox bilden.

3. **Secure by Default**  
   Netzwerk aus, JS-Bridges minimiert, Ressourcen begrenzt.

4. **Browser Native**  
   Keine Deno- oder Node-Pflicht.

5. **Deterministisch vor clever**  
   Klare Grenzen und reproduzierbares Verhalten sind wichtiger als maximale Shell-Magie.

6. **Incremental Complexity**  
   V1: funktionales Backend. V2+: Helper, richer tooling, Streaming, Snapshots.

## 9. Scope von V1

V1 umfasst folgende Deliverables:

### 9.1 Paket und öffentliche API
- npm-Paket `@mayflower/mayflower-sandboxjs`
- ESM-only Build
- TypeScript-Typen
- Browser-Entry-Point
- Worker-Assets / WASM-Assets
- Dokumentation und Beispielintegration mit DeepAgents JS

### 9.2 DeepAgents-Kompatible Sandbox-Klasse
Eine konkrete Klasse, z. B.:

```ts
export class BrowserWasmSandbox extends BaseSandbox {
  readonly id: string;
  execute(command: string): Promise<ExecuteResponse>;
  uploadFiles(files: Array<[string, Uint8Array]>): Promise<FileUploadResponse[]>;
  downloadFiles(paths: string[]): Promise<FileDownloadResponse[]>;
  close(): Promise<void>;
}
```

### 9.3 Shell-Runtime
- POSIX-nahe Shell in Web Worker
- Unterstützung der für `BaseSandbox` nötigen Kommandos
- Unterstützung von Pipes, Redirects und Chaining im definierten Umfang
- feste Arbeitswurzel `/`

### 9.4 Python-Runtime
- Pyodide in separatem Worker
- Unterstützung mindestens für:
  - `python -c "..."`
  - `python3 -c "..."`
  - `python file.py`
  - `python3 /path/to/file.py args`
  - `__PYTHON__`-sentinelbasierte Direkt-Ausführung
- Optionaler persistenter Python-Interpreterzustand pro Sandbox

### 9.5 Gemeinsamer Workspace
- gemeinsames Pfadmodell für Shell und Python
- Upload/Download gegen denselben Workspace
- optionale Persistenz über Browser-Storage

### 9.6 Test- und Qualitätslieferumfang
- Unit-Tests
- Browser-Integrationstests
- Contract-Tests gegen DeepAgents-Semantik
- Beispiel-App

## 10. Funktionale Anforderungen

## 10.1 Interface- und Kompatibilitätsanforderungen

### FR-001 — BaseSandbox als Fundament
Das Produkt **muss** `BaseSandbox` erweitern, sofern keine technisch zwingende Ausnahme entsteht. Ziel ist minimale Abweichung von der offiziellen DeepAgents-Implementierung und automatische Vererbung der Dateitool-Semantik.  
Priorität: P0

### FR-002 — Vollständige `SandboxBackendProtocol`-Erfüllung
Die Klasse **muss** DeepAgents als Sandbox-Backend erkennbar machen:
- `id` ist `string`
- `execute` ist implementiert
- Upload/Download sind implementiert  
Priorität: P0

### FR-003 — `execute()`-Vertrag
`execute(command)` **muss** zurückgeben:
- `output: string`
- `exitCode: number | null`
- `truncated: boolean`  
`output` enthält kombinierte stdout/stderr-Ausgabe in Benutzerreihenfolge soweit technisch möglich.  
Priorität: P0

### FR-004 — Partial Success für Datei-Transfer
`uploadFiles()` und `downloadFiles()` **müssen** Partial Success unterstützen und pro Eintrag ein Ergebnis liefern.  
Priorität: P0

### FR-005 — Standardisierte Fehlercodes
Datei-Transfers **müssen** die standardisierten Fehlercodes verwenden:
`file_not_found`, `permission_denied`, `is_directory`, `invalid_path`.  
Priorität: P0

### FR-006 — DeepAgents-Dateitools unverändert nutzbar
Mit der Sandbox **müssen** die von `BaseSandbox` gelieferten Operationen ohne Produkt-spezifische Anpassung funktionieren:
- `lsInfo`
- `read`
- `readRaw`
- `grepRaw`
- `globInfo`
- `write`
- `edit`  
Priorität: P0

## 10.2 Workspace und Dateisystem

### FR-010 — Einheitlicher logischer Root
Die Sandbox **muss** einen logischen Root `/` anbieten. Alle Pfade sind POSIX-artige absolute Pfade.  
Priorität: P0

### FR-011 — Pfadvalidierung
Folgendes **muss** verhindert oder normalisiert werden:
- Directory Traversal (`..`)
- leere oder ungültige Pfade
- inkonsistente Slash-Formate
- Host-spezifische Pfadformen (Windows-Laufwerke etc.)  
Priorität: P0

### FR-012 — Directory-Semantik
Directories **müssen** für `lsInfo()` mit `is_dir = true` und trailing slash im Pfad abbildbar sein, wie von DeepAgents erwartet.  
Priorität: P0

### FR-013 — Text- und Binärdateien
Upload/Download **müssen** Binärdaten unterstützen. Python- und Shell-Runtime **müssen** Dateien lesen/schreiben können, die über `uploadFiles()` eingebracht wurden.  
Priorität: P0

### FR-014 — Persistenzmodus
Das Produkt **muss** mindestens zwei Workspace-Modi unterstützen:
- `memory`
- `persistent`

Für `persistent` ist `auto` zulässig: bevorzugt OPFS, Fallback IndexedDB.  
Priorität: P1

### FR-015 — Storage-Adapter
Es **soll** eine interne Adapter-Schicht geben:
- `MemoryWorkspaceAdapter`
- `OpfsWorkspaceAdapter`
- `IndexedDbWorkspaceAdapter`  
Priorität: P1

### FR-016 — Dateigrößenlimit
V1 **muss** ein konfigurierbares per-file Limit besitzen. Vorgeschlagener Default: 20 MiB pro Datei.  
Priorität: P1

## 10.3 Shell-Runtime

### FR-020 — POSIX-kompatible Mindestbefehle
Die Shell-Runtime **muss** mindestens genug Funktionalität bereitstellen, damit die von `BaseSandbox` konstruierten Kommandos stabil laufen. Das umfasst effektiv:
- Shell-Quoting mit `'...'`
- `if/then/elif/fi`
- `test` / `[ ]`
- `awk`
- `grep`
- `find`
- `stat`
- `printf`
- `sh -c`
- Redirects `>`, `>>`, `<`, `2>/dev/null`
- Chaining `&&`, `||`, `;`  
Priorität: P0

### FR-021 — BusyBox- oder äquivalente Runtime
Die Shell **muss** entweder auf BusyBox-WASM oder auf einer funktional äquivalenten, browsergeeigneten POSIX-Shell aufbauen.  
Priorität: P0

### FR-022 — Shell-CWD
Jeder `execute()`-Aufruf **muss** in einem definierten Start-CWD beginnen. V1 setzt Start-CWD auf `/`. Persistente `cd`-Semantik über mehrere Aufrufe hinweg ist **nicht erforderlich**.  
Priorität: P1

### FR-023 — Pipeline-Unterstützung
Shell-Pipelines zwischen Shell-Kommandos **müssen** funktionieren.  
Beispiele:
- `echo hello | grep hello`
- `cat /tmp/a.txt | wc -l`  
Priorität: P1

### FR-024 — Mixed chaining mit Python
Folgendes **muss** funktionieren:
- `python /tmp/test.py && grep foo /tmp/out.txt`
- `python -c "print('ok')" ; echo done`  
Priorität: P0

**Begründung:** Für DeepAgents reicht reines Top-Level-Routing nicht aus; Python muss innerhalb derselben Sandbox orchestrierbar sein.

## 10.4 Python-Runtime

### FR-030 — Pyodide im Worker
Python **muss** in Pyodide innerhalb eines dedizierten Workers ausgeführt werden, um die UI nicht zu blockieren.  
Priorität: P0

### FR-031 — Unterstützte Python-Einstiegspunkte
V1 **muss** unterstützen:
1. `__PYTHON__\n...code...`
2. `python -c "..."`
3. `python3 -c "..."`
4. `python /path/script.py [args...]`
5. `python3 /path/script.py [args...]`  
Priorität: P0

### FR-032 — Python als Shell-Kommando
Neben Top-Level-Routing **muss** V1 intern ein `python`-/`python3`-Kommando in der Shell-Welt bereitstellen, damit gemischte Shell-Kommandos funktionieren.  
Priorität: P0

### FR-033 — Gemeinsame Dateien
Python-Ausführung **muss** auf denselben Workspace zugreifen wie die Shell. Änderungen aus Python müssen für nachfolgende Shell-Kommandos sichtbar sein und umgekehrt.  
Priorität: P0

### FR-034 — `sys.argv`
Bei `python file.py arg1 arg2` **muss** `sys.argv` konsistent gesetzt werden.  
Priorität: P1

### FR-035 — Optional stateful Python
Das Produkt **soll** einen Modus `statefulPython: boolean` unterstützen.  
- `true`: Interpreter bleibt pro Sandbox erhalten.
- `false`: sauberer Python-Context pro Ausführung.  
Priorität: P1

### FR-036 — `python -m`
V1 **soll** `python -m modulname ...` unterstützen, sofern das Modul in der Runtime vorhanden ist.  
Priorität: P2

## 10.5 Ausführungssteuerung

### FR-040 — Timeout
Jeder `execute()`-Aufruf **muss** ein konfigurierbares Timeout haben. Bei Timeout gilt:
- Worker-Ausführung wird abgebrochen oder hart beendet
- `exitCode = null`
- `output` enthält einen klaren Timeout-Hinweis
- `truncated` bleibt semantisch unabhängig vom Timeout  
Priorität: P0

### FR-041 — Output-Limit
Die Sandbox **muss** ein konfigurierbares Outputlimit besitzen. Bei Überschreitung:
- weitere Ausgabe wird abgeschnitten
- `truncated = true`  
Priorität: P0

### FR-042 — Serialisierung des Workspace-Zugriffs
Es **muss** verhindert werden, dass konkurrierende `execute()`-Aufrufe denselben Workspace inkonsistent schreiben. V1 darf dafür eine einfache Mutex-/Queue-Strategie verwenden.  
Priorität: P0

### FR-043 — Saubere Resultatabbildung
Shell- und Python-Fehler **müssen** auf denselben `ExecuteResponse`-Vertrag reduziert werden.  
Priorität: P0

## 10.6 Sicherheit und Isolation

### FR-050 — Keine Host-Dateisystemfreigabe
Die Sandbox **darf** keinen direkten Zugriff auf das Nutzer-Dateisystem oder die Host-Umgebung bekommen, außer explizit via `uploadFiles()`/`downloadFiles()` oder optionalem, späterem File-System-Access-Feature.  
Priorität: P0

### FR-051 — Netzwerk standardmäßig aus
`allowNetwork` **muss** standardmäßig `false` sein.  
Priorität: P0

### FR-052 — Python-Netzwerk-Härtung
Wenn `allowNetwork = false`, **muss** die Laufzeit soweit praktikabel gehärtet werden durch:
- Stub/Block von `fetch`
- Stub/Block von `XMLHttpRequest`
- Stub/Block von `WebSocket`
- Verhinderung von `micropip.install()` bzw. alternativen Downloadpfaden
- Sperren bzw. Überschreiben bekannter Pyodide-HTTP-Helper  
Priorität: P0

### FR-053 — Minimierte JS-Brücke
Die Python-Runtime **soll** keinen unnötig mächtigen JS-Zugriff erhalten. Ziel ist ein minimales Worker-Global und keine Freigabe privilegierter APIs.  
Priorität: P1

### FR-054 — Resource Limits
Das Produkt **muss** Limits für mindestens folgende Ressourcen anbieten:
- Execution timeout
- Max output bytes
- Max uploaded bytes per file
- Max total workspace bytes  
Priorität: P1

## 11. Nicht-funktionale Anforderungen

## 11.1 Performance
- Cold Start Python initial unter 6 s auf Desktop-Browsern
- Subsequent `execute()` bei warmem Worker typischerweise unter 2 s für kleine Kommandos
- Kleine `uploadFiles()`/`downloadFiles()` unter 200 ms lokal
- Keine UI-Blockierung im Main Thread

## 11.2 Browser-Support
V1 Ziel:
- Chromium aktuell
- Firefox aktuell
- Safari/WebKit aktuell, soweit Pyodide + gewählte WASM-Shell stabil laufen

`persistent: auto` darf Browser-spezifisch degradieren.

## 11.3 Zuverlässigkeit
- deterministische Fehlerabbildung
- keine stillen Datenverluste
- sauberes Aufräumen bei Worker-Crash
- Wiederherstellung oder definierter Fail-Fast-Zustand

## 11.4 Entwicklererfahrung
- API in < 20 Zeilen integrierbar
- klare Fehlermeldungen
- bundlerfreundliche Asset-Konfiguration
- gute Testbarkeit in CI

## 11.5 Beobachtbarkeit
- Debug-Logs optional
- Timing-Metriken optional
- Hook für `onEvent` / `logger` optional

## 12. Produktarchitektur

## 12.1 Zielarchitektur

```text
App / DeepAgents JS
        |
        v
BrowserWasmSandbox (extends BaseSandbox)
        |
        +-- WorkspaceManager
        |     +-- Memory / OPFS / IndexedDB adapter
        |     +-- path validation
        |     +-- workspace lock
        |
        +-- ExecuteRouter
        |     +-- direct python sentinel routing
        |     +-- shell command dispatch
        |
        +-- ShellWorker
        |     +-- BusyBox / POSIX shell WASM
        |     +-- python shim command
        |
        +-- PythonWorker
              +-- Pyodide
              +-- stateful interpreter (optional)
              +-- network hardening
```

## 12.2 Architekturprinzipien

### AP-001 — Facade im Main Thread
`BrowserWasmSandbox` ist die einzige öffentliche Fassade. DeepAgents sieht genau eine Sandbox.

### AP-002 — Worker-Isolation
Shell und Python laufen in separaten Workern, damit:
- Main Thread frei bleibt
- Abstürze isoliert bleiben
- Sicherheitsmaßnahmen workerlokal gesetzt werden können

### AP-003 — Workspace als kanonische Quelle
Der kanonische Workspace liegt **nicht** primär in Pyodide-FS oder Shell-MEMFS, sondern in einer produktinternen Workspace-Schicht.  
Ablauf pro Ausführung:
1. relevante Dateien in Runtime-FS spiegeln,
2. Code/Command ausführen,
3. geänderte Dateien zurückschreiben,
4. Workspace committen.

Das verhindert, dass Shell- und Python-Runtime getrennte Wahrheiten besitzen.

### AP-004 — Python-Shim in der Shell
Die Shell bekommt ein internes Kommando `python`/`python3`, das Aufrufe an den PythonWorker bridged. Das ist die Voraussetzung für gemischte Kommandos.

### AP-005 — Serielle Commit-Phase
Jeder `execute()`-Aufruf läuft transaktional gegen den Workspace:
- Lock acquire
- Runtime sync in
- execute
- sync out
- unlock

## 13. Technische Designentscheidungen

## 13.1 BaseSandbox erweitern statt Protokoll von Hand bauen
**Entscheidung:** `BrowserWasmSandbox` erweitert `BaseSandbox`.

**Begründung:**  
DeepAgents dokumentiert explizit, dass Provider im Kern `execute()` implementieren und `BaseSandbox` den Rest übernimmt. Das reduziert Divergenz und hält das Produkt eng an der offiziellen Semantik.  
Referenzen: R1, R2, R5

## 13.2 Kein 1:1-Port der Deno-/Postgres-Architektur
**Entscheidung:** Browser-Workspace ersetzt Postgres; Browser-Worker ersetzen Deno.

**Begründung:**  
Das bestehende Projekt ist architektonisch wertvoll, aber die Browser-Version hat andere Randbedingungen und benötigt keine Serverpersistenz.  
Referenzen: R6, R7, R8

## 13.3 OPFS/IndexedDB statt serverseitigem VFS
**Entscheidung:** Persistenter Workspace im Browser, bevorzugt OPFS, fallback IndexedDB.

**Begründung:**  
OPFS ist browserseitig privat und für performantes, persistentes Lesen/Schreiben ausgelegt. Pyodide unterstützt für Persistenz außerdem IDBFS-Mounts; für das Gesamtprodukt ist eine JS-seitige Workspace-Schicht jedoch kontrollierbarer als zwei unabhängige Runtime-Dateisysteme.  
Referenzen: R10, R12

## 13.4 Pyodide nicht direkt im Main Thread
**Entscheidung:** Immer in Worker.

**Begründung:**  
Pyodide-Dokumentation empfiehlt bzw. zeigt Worker-Nutzung für asynchrone, UI-schonende Ausführung.  
Referenz: R11

## 13.5 Netzwerk standardmäßig aus
**Entscheidung:** Opt-in statt Opt-out.

**Begründung:**  
DeepAgents-Dokumentation weist explizit auf Exfiltrationsrisiken hin. Zusätzlich erlaubt Pyodide per `js`-Bridge und HTTP-Helfern Netzwerkzugriffe; `micropip` kann Pakete aus dem Netz laden. Deshalb ist ein deny-by-default-Modell zwingend.  
Referenzen: R1, R13, R14, R15, R16

## 14. Öffentliche API-Anforderungen

## 14.1 Konstruktion

```ts
export interface BrowserWasmSandboxOptions {
  id?: string;
  persistence?: "memory" | "persistent" | "auto";
  allowNetwork?: boolean;           // default false
  statefulPython?: boolean;         // default true
  timeoutMs?: number;               // default 60000
  maxOutputBytes?: number;          // default 1048576
  maxFileBytes?: number;            // default 20971520
  maxWorkspaceBytes?: number;       // default 104857600
  assetBaseUrl?: string;            // optional for self-hosted WASM assets
  debug?: boolean;
}
```

## 14.2 Lebenszyklus

```ts
const sandbox = await BrowserWasmSandbox.create(options);
await sandbox.uploadFiles([...]);
const result = await sandbox.execute("python /tmp/test.py && grep ok /tmp/out.txt");
const files = await sandbox.downloadFiles(["/tmp/out.txt"]);
await sandbox.close();
```

### Anforderungen
- `create()` initialisiert Worker und Assets
- `close()` terminiert Worker und schließt Handles
- optional `reset()` und `clearWorkspace()` in V1.1+

## 15. Ausführungsmodell im Detail

## 15.1 Command Routing

V1 unterscheidet intern drei Pfade:

### Modus A — `__PYTHON__` Sentinel
Wenn `command` mit `__PYTHON__\n` beginnt:
- Sentinel entfernen
- Code direkt im PythonWorker ausführen
- Dateiänderungen committen

### Modus B — Einfache Python-Direktaufrufe
Wenn `command` syntaktisch einem einfachen Python-Aufruf entspricht:
- `python -c`
- `python3 -c`
- `python file.py`
- `python3 file.py`
Dann **kann** der Router direkt den PythonWorker ansprechen.

### Modus C — Allgemeine Shell
Alle anderen Kommandos laufen über die Shell.  
Die Shell kennt ihrerseits das interne `python`-Shim-Kommando, damit Mischformen möglich werden.

## 15.2 Warum Direkt-Routing plus Python-Shim?
Nur Direkt-Routing wäre zu schwach für:
- `python script.py && grep foo file`
- `python -c "..." ; echo done`

Nur Python-Shim ohne Direkt-Routing wäre langsamer und komplizierter für sentinelbasierte Codeblöcke.  
Darum ist die Kombination die robusteste Produktlösung.

## 15.3 Dateisynchronisierung

### Mindestanforderung für V1
Vor jeder Ausführung:
- Workspace vollständig oder inkrementell in Runtime spiegeln

Nach jeder Ausführung:
- geänderte Dateien aus Runtime extrahieren
- in Workspace committen

### Optimierungspfad ab V1.1
- Dirty-file tracking
- file-hash diffing
- selective mount/sync

## 16. DeepAgents-spezifische Kompatibilitätsdetails

## 16.1 `write()`-Semantik
Weil `BaseSandbox.write()` zuerst Existenz prüft und nur neue Dateien anlegt, muss das Upload/Download-Verhalten die Existenz sauber abbilden. Bestehende Dateien dürfen nicht fälschlich als fehlend erscheinen.

## 16.2 `edit()`-Semantik
`BaseSandbox.edit()` lädt die Datei, ersetzt Strings in JavaScript und schreibt die Datei zurück. Das Produkt muss daher insbesondere große Dateien speicherschonend handhaben und Upload-Fehler sauber mappen.

## 16.3 `grepRaw()`-Nuance
Wichtig: Die aktuelle `BaseSandbox`-Implementierung nutzt literal/fixed-string-Suche (`grep -F`) statt allgemeiner Regex-Semantik. `mayflower_sandboxjs` muss hier **BaseSandbox-kompatibel** bleiben, auch wenn Protokollkommentare historisch anders klingen.  
Referenz: R2, R3

## 16.4 `globInfo()`-Nuance
`globInfo()` matcht relativ zum Search-Base-Pfad. Das Produkt muss diese Relativpfad-Semantik beibehalten.  
Referenz: R2

## 16.5 CompositeBackend-Kompatibilität
Dokumentation und Beispiele **müssen** klar sagen:
- Wird `CompositeBackend` verwendet, muss `BrowserWasmSandbox` das Default-Backend sein, wenn `execute()` verfügbar sein soll.  
Referenz: R4

## 17. Sicherheitsmodell

## 17.1 Bedrohungsmodell
Das Produkt schützt primär gegen:
- Zugriff auf Host-Dateisystem
- Zugriff auf Host-Umgebungsvariablen
- unbegrenzte CPU-/Output-Nutzung
- triviale Netz-Exfiltration in Default-Konfiguration

Das Produkt schützt **nicht vollständig** gegen:
- alle Side-Channels im Browser
- kompromittierte Drittbibliotheken
- App-seitige Leaks über bewusst freigegebene APIs
- unsichere Hosting-Konfigurationen

## 17.2 Security Requirements

### SR-001
Worker dürfen nur die für das Produkt nötigen APIs sehen.

### SR-002
Netzwerkfähige globale APIs werden bei `allowNetwork = false` deaktiviert oder überschrieben.

### SR-003
`micropip.install()` wird bei `allowNetwork = false` blockiert.

### SR-004
Keine Host-Secrets werden in Worker injected.

### SR-005
WASM-Assets sollen versioniert und vorzugsweise self-hosted ausgeliefert werden.

### SR-006
Pfadvalidierung erfolgt sowohl API-seitig als auch runtime-nah.

## 18. Persistenz- und Speicherstrategie

## 18.1 Default-Verhalten
`persistence: "auto"`:
1. OPFS, wenn stabil verfügbar
2. sonst IndexedDB
3. sonst Memory

## 18.2 Snapshot-Logik
Für persistenten Workspace soll das Produkt mindestens:
- Dateien
- Metadaten (mtime, size soweit verfügbar)
- optionale Python-State-Metadaten

verwalten.

### V1-Vereinfachung
Der persistierte Python-State selbst muss nicht binär serialisiert werden, wenn dies die Zuverlässigkeit verschlechtert. Es reicht in V1, den Dateisystemzustand zu persistieren und den Interpreter warm zu halten, solange die Seite offen ist.

## 19. Fehler- und Recovery-Verhalten

### ER-001
Crash eines Workers führt zu definiertem Fehlerzustand in `execute()`.

### ER-002
Workspace darf bei Crash nicht in teilweise geschriebenem Zustand enden; Commit erst nach erfolgreichem Sync-out.

### ER-003
Initialisierungsfehler der Assets liefern verständliche Diagnose:
- Asset nicht gefunden
- WASM-Ladevorgang fehlgeschlagen
- Browser nicht unterstützt

### ER-004
Ungültige Pfade liefern `invalid_path`.

### ER-005
Directory-Download liefert `is_directory`.

## 20. Packaging- und Distributionsanforderungen

### PKG-001
Paket muss mit Vite funktionieren.

### PKG-002
Paket muss mit Next.js Client-Komponenten funktionieren.

### PKG-003
WASM-/Worker-Assets müssen bundlerfreundlich referenzierbar sein.

### PKG-004
Dokumentation muss zwei Betriebsmodi beschreiben:
- gebündelte Assets
- self-hosted Assets mit `assetBaseUrl`

### PKG-005
Keine Deno- oder Node-Builtins im Browser-Build.

## 21. Teststrategie

## 21.1 Unit Tests
- Pfadnormalisierung
- Error-Code-Mapping
- Routing-Erkennung
- Workspace-Locking
- Truncation
- Timeout-Handling
- Netzwerk-Härtungs-Guards

## 21.2 Integrationstests
- `uploadFiles` → `execute` → `downloadFiles`
- Shell schreibt Datei, Python liest sie
- Python schreibt Datei, Shell greift danach darauf zu
- Mischkommando mit `python ... && grep ...`
- `BaseSandbox`-geerbte Methoden (`read`, `write`, `edit`, `lsInfo`, `globInfo`, `grepRaw`)

## 21.3 Browsermatrix
Playwright:
- Chromium
- Firefox
- WebKit

## 21.4 DeepAgents-E2E
- `createDeepAgent({ backend: sandbox })`
- Agent nutzt `execute`
- Agent nutzt `read_file`, `write_file`, `edit_file`, `glob`, `grep`
- Beispiel-Task: Datei erzeugen, Python ausführen, Ergebnis verifizieren

## 21.5 Contract Tests
Es soll ein Contract-Test-Paket existieren, das die offizielle DeepAgents-Semantik abprüft. Falls das veröffentlichte LangChain-Standardtest-Paket praktikabel ist, soll es in CI ausgeführt werden; andernfalls muss eine äquivalente interne Contract-Suite gepflegt werden.  
Referenz: R17

## 22. Akzeptanzkriterien / Definition of Done

Das Produkt gilt für V1 als fertig, wenn:

1. Eine veröffentlichbare `BrowserWasmSandbox` existiert.
2. Die Klasse `BaseSandbox` erweitert.
3. `execute`, `uploadFiles`, `downloadFiles` produktiv implementiert sind.
4. Ein DeepAgent die Sandbox direkt als Backend nutzen kann.
5. Alle geerbten Dateitools in E2E-Tests funktionieren.
6. Shell und Python denselben Workspace teilen.
7. `python -c`, `python file.py` und `__PYTHON__` funktionieren.
8. Mischkommandos wie `python /tmp/x.py && grep ok /tmp/y.txt` funktionieren.
9. Upload/Download Partial Success korrekt abgebildet wird.
10. Netzwerk in Default-Konfiguration effektiv blockiert ist.
11. Es Browser-Integrationstests für mindestens Chromium und Firefox gibt.
12. Es eine Beispiel-App und eine Integrationsdokumentation gibt.

## 23. Meilensteine

## Phase 0 — Architekturspike (1–2 Wochen)
Ergebnis:
- Runtime-Auswahl final
- PythonWorker POC
- ShellWorker POC
- gemeinsamer Workspace-POC
- Risikobewertung Mixed-Command-Ausführung

## Phase 1 — Minimal lauffähiges Backend (2–3 Wochen)
Ergebnis:
- `BrowserWasmSandbox extends BaseSandbox`
- `execute`, `uploadFiles`, `downloadFiles`
- `memory`-Workspace
- einfache Shell
- einfacher Python-Call
- DeepAgents-POC

## Phase 2 — Gemeinsamer Workspace + Persistenz (2–3 Wochen)
Ergebnis:
- Sync-in/out
- OPFS/IndexedDB
- Pfadvalidierung
- Commit-/Lock-Modell

## Phase 3 — Python-Shim & Mixed Commands (2–3 Wochen)
Ergebnis:
- internes `python`-Shim
- chaining mit Shell
- robuste Exit-Code-Propagation

## Phase 4 — Hardening & Browsermatrix (2 Wochen)
Ergebnis:
- Netzwerkblockaden
- Timeouts
- Outputlimits
- Crash-Recovery
- Playwright-Matrix

## Phase 5 — Docs & Release (1 Woche)
Ergebnis:
- README
- DeepAgents-Integration Guide
- API Docs
- Beispiel-App
- Release 1.0.0

## 24. Hauptrisiken und Gegenmaßnahmen

## Risiko A — Shell-Runtime zu unvollständig
**Problem:** `BaseSandbox` generiert Shell-Kommandos, die mehr als bloß `echo`/`cat` benötigen.  
**Mitigation:** Früher Contract-Test gegen exakt diese Kommandos; BusyBox/ash oder äquivalente POSIX-Shell als harte Anforderung.

## Risiko B — Python/Workspace-Sync inkonsistent
**Problem:** Shell und Python sehen unterschiedliche Dateistände.  
**Mitigation:** Kanonischer Workspace außerhalb der Runtime-FS, transaktionaler Sync, serielle Execute-Queue.

## Risiko C — Netzwerk trotz Default-Sperre erreichbar
**Problem:** Pyodide hat JS-Bridge und HTTP-Helfer.  
**Mitigation:** Worker-Global härten, `fetch` und Co. stubs, `micropip` blockieren, dokumentierte Grenzen offen benennen.

## Risiko D — Browser-/Bundler-Probleme mit Worker/WASM
**Problem:** Unterschiedliche Asset-Auflösung in Vite, Next, WebKit.  
**Mitigation:** Asset-Layer und Testmatrix früh aufbauen; self-hosted asset mode unterstützen.

## Risiko E — Persistenzadapter komplexer als geplant
**Problem:** OPFS/IndexedDB verhalten sich browserspezifisch unterschiedlich.  
**Mitigation:** `memory`-Mode zuerst produktionsfähig machen, persistenten Modus schrittweise aktivieren.

## 25. Offene Entscheidungen

1. Welche Shell-Runtime wird final verwendet: eigener BusyBox-WASM-Build oder alternative POSIX-WASM-Shell?
2. Wird `python -m` in V1 P1 oder P2?
3. Soll `statefulPython` default `true` oder `false` sein?
4. Wird `persistent: auto` standardmäßig aktiviert oder `memory`?
5. Wird OPFS direkt als Primärspeicher oder nur via Adapter genutzt?
6. Sollen Streaming-Logs in V1 vorgesehen werden oder nur vollständige `ExecuteResponse`?

## 26. Empfohlene Default-Produktentscheidungen

Für V1 werden folgende Defaults empfohlen:

- `persistence: "memory"`
- `statefulPython: true`
- `allowNetwork: false`
- `timeoutMs: 60000`
- `maxOutputBytes: 1 MiB`
- `maxFileBytes: 20 MiB`
- `maxWorkspaceBytes: 100 MiB`

**Begründung:**  
Diese Defaults balancieren Nutzbarkeit, Sicherheit und Speicherverbrauch. Persistenz bleibt opt-in, weil sie browser- und bundlerabhängiger ist als der reine In-Memory-Betrieb.

## 27. Release-Kriterium aus Produktsicht

Release 1.0.0 darf erst erfolgen, wenn das Produkt in einer realen DeepAgents-JS-Beispielanwendung folgende Aufgabe zuverlässig löst:

1. Seed per `uploadFiles()`
2. Agent liest Code
3. Agent schreibt neue Python-Datei
4. Agent führt `python /tmp/script.py` aus
5. Agent nutzt `grep`/`read_file` zum Prüfen der Ergebnisse
6. App zieht Artefakte per `downloadFiles()` heraus

Damit ist bewiesen, dass die Sandbox **nicht nur isoliert Code ausführt**, sondern tatsächlich den DeepAgents-Arbeitsmodus unterstützt.

## 28. Klare Produktempfehlung

**Empfehlung:** `mayflower_sandboxjs` als browser-natives `BaseSandbox`-basiertes Produkt bauen, mit:
- Pyodide im PythonWorker,
- BusyBox-/POSIX-Shell im ShellWorker,
- kanonischem JS-Workspace,
- internem `python`-Shim für die Shell,
- opt-in Persistenz,
- deny-by-default Netzwerkpolitik.

Das ist der kleinste realistische Produktzuschnitt, der:
- DeepAgents JS vollständig bedient,
- den Browser als Zielplattform ernst nimmt,
- und den Kern von `mayflower_sandbox` in praktikabler Form weiterführt.

## 29. Quellenbasis

### R1 — DeepAgents Sandboxes Docs
https://docs.langchain.com/oss/javascript/deepagents/sandboxes

### R2 — DeepAgents JS `BaseSandbox`
https://raw.githubusercontent.com/langchain-ai/deepagentsjs/main/libs/deepagents/src/backends/sandbox.ts

### R3 — DeepAgents JS `protocol.ts`
https://raw.githubusercontent.com/langchain-ai/deepagentsjs/main/libs/deepagents/src/backends/protocol.ts

### R4 — DeepAgents JS `CompositeBackend`
https://raw.githubusercontent.com/langchain-ai/deepagentsjs/main/libs/deepagents/src/backends/composite.ts

### R5 — DeepAgents JS lokales Sandbox-Beispiel
https://raw.githubusercontent.com/langchain-ai/deepagentsjs/main/examples/sandbox/local-sandbox.ts

### R6 — `mayflower_sandbox` Repository / README
https://github.com/mayflower/mayflower_sandbox

### R7 — `mayflower_sandbox` Index / Docs
https://raw.githubusercontent.com/mayflower/mayflower_sandbox/main/docs/index.md

### R8 — `mayflower_sandbox` System Design
https://raw.githubusercontent.com/mayflower/mayflower_sandbox/main/docs/architecture/system-design.md

### R9 — `mayflower_sandbox` Command Routing
https://raw.githubusercontent.com/mayflower/mayflower_sandbox/main/docs/architecture/command-routing.md

### R10 — MDN OPFS
https://developer.mozilla.org/en-US/docs/Web/API/File_System_API/Origin_private_file_system

### R11 — Pyodide in Web Worker
https://pyodide.org/en/stable/usage/webworker.html

### R12 — Pyodide File System / IDBFS
https://pyodide.org/en/stable/usage/file-system.html

### R13 — Pyodide Zugriff auf JavaScript Scope
https://pyodide.org/en/stable/usage/quickstart.html

### R14 — Pyodide HTTP API
https://pyodide.org/en/stable/usage/api/python-api/http.html

### R15 — micropip API
https://micropip.pyodide.org/en/stable/project/api.html

### R16 — Pyodide Python API Übersicht
https://pyodide.org/en/stable/usage/api/python-api.html

### R17 — LangChain Veröffentlichung `@langchain/sandbox-standard-tests`
https://github.com/langchain-ai/deepagentsjs/releases