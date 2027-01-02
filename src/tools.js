/**
 * Complete 28-Tool MCP 2025-11-25 Catalog for DI Dive (v0.10.0).
 * Zero external dependencies — pure Node.js (>= 18).
 *
 * Matches `docs/ARCHITECTURE.md` & `docs/MULTI-MODEL-HARNESS-BLUEPRINT-2027.md` with full
 * MCP 2025-11-25 annotations (`readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`),
 * toolset profile filtering, progressive deferred tool discovery (`desktop_tool_search`),
 * and parameter normalization.
 */

'use strict';

const { getToolSearchDefinition } = require('./harness-tool-search');

const POSTCONDITION_SCHEMA = Object.freeze({
  type: 'object',
  description: 'Optional closed-loop postcondition verified after write action; verified:false is never reported as success.',
  properties: {
    valueEquals: { type: 'string', description: 'Assert control read-back value equals this string.' },
    valueContains: { type: 'string', description: 'Assert control read-back value contains this substring.' },
    elementAppears: {
      type: 'object',
      description: 'Assert a matching UIA element appears after the action.',
      properties: {
        query: { type: 'string' },
        role: { type: 'string' },
        automationId: { type: 'string' }
      },
      additionalProperties: false
    },
    elementGone: {
      type: 'object',
      description: 'Assert a matching UIA element disappears after the action.',
      properties: {
        query: { type: 'string' },
        role: { type: 'string' },
        automationId: { type: 'string' }
      },
      additionalProperties: false
    },
    windowOpens: {
      type: 'object',
      description: 'Assert a window matching title or processName opens.',
      properties: {
        title: { type: 'string' },
        processName: { type: 'string' }
      },
      additionalProperties: false
    },
    screenChanged: { type: 'boolean', description: 'Assert 8x8 tile delta screenshot detects visual change.' },
    minChangedTiles: { type: 'integer', minimum: 1, maximum: 64, description: 'Minimum changed tiles for screenChanged (default 1).' }
  },
  additionalProperties: false
});

const HEALING_SCHEMA = Object.freeze({
  type: 'object',
  description: 'Bounded runtime self-healing options (never heals past sensitive windows, pause, kill switch, or hit-test guards).',
  properties: {
    enabled: { type: 'boolean', description: 'Enable bounded runtime self-healing (default true).' },
    healingMode: { type: 'string', enum: ['auto', 'recommend_only', 'off'], description: 'Optional per-call healing governance mode override.' },
    maxAttempts: { type: 'integer', minimum: 1, maximum: 4, description: 'Maximum bounded attempts (default 3).' },
    maxHealingMs: { type: 'integer', minimum: 1000, maximum: 20000, description: 'Total recovery time budget in ms (default 6000).' },
    allowDismissPopups: { type: 'boolean', description: 'Explicit opt-in to dismiss known harmless popups covering the target (default false).' },
    allowRefocusOccluded: { type: 'boolean', description: 'Explicit opt-in to refocus target window when covered by a non-sensitive window (default false for popups).' },
    allowedPopupLabels: {
      type: 'array',
      items: { type: 'string' },
      description: 'Optional allow-list of harmless popup button labels when allowDismissPopups is true.'
    },
    allowRelaunch: { type: 'boolean', description: 'Explicit opt-in to relaunch a crashed target app (default false).' },
    relaunchTarget: { type: 'string', description: 'Executable or path to relaunch when allowRelaunch is true.' },
    idempotent: { type: 'boolean', description: 'Set false to explicitly mark an action non-idempotent (zero duplicate retries on uncertain effect).' },
    fingerprint: { type: 'object', description: 'Optional 8-attribute element fingerprint for recovery if ref becomes stale.' }
  },
  additionalProperties: false
});

const TOOLS = Object.freeze([
  {
    name: 'desktop_status',
    description:
      'Return live DI Drive health, pause/kill-switch state, autonomy mode, active foreground window, virtual screen dimensions, UIA-vs-Vision telemetry ratio, companion dock state, multi-host connectors, and federated VionixAI Chrome Extension hubs (:17380-:17410). Also opens the DI Dive side-pane Companion UI in MCP App hosts such as Antigravity.',
    _meta: {
      ui: {
        resourceUri: 'ui://di-dive/companion.html'
      },
      'com.google.antigravity/ui': {
        entrypoints: [
          { type: 'aux_pane', title: 'DI Dive', hideFloatingComposer: true },
          { type: 'global', title: 'DI Dive' }
        ]
      }
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false
    },
    inputSchema: {
      type: 'object',
      properties: {
        probeChrome: {
          type: 'boolean',
          description: 'Probe local VionixAI Chrome Extension hubs (:17380-:17410). Defaults to true.'
        }
      },
      additionalProperties: false
    }
  },
  {
    name: 'desktop_list_windows',
    description:
      'Enumerate all visible, non-cloaked top-level Windows desktop windows with hwnd, title, processName, PID, bounds, minimized/maximized state, safety classification, and browser flag.',
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false
    },
    inputSchema: {
      type: 'object',
      properties: {
        filter: {
          type: 'string',
          description: 'Optional case-insensitive substring filter applied to window title or processName.'
        }
      },
      additionalProperties: false
    }
  },
  {
    name: 'desktop_focus_window',
    description:
      'Focus, restore, maximize, minimize, snap (snap_left/snap_right/center), or close a top-level Windows window by hwnd, titleContains, or processName.',
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
      openWorldHint: false
    },
    inputSchema: {
      type: 'object',
      properties: {
        hwnd: { type: 'number', description: 'Exact Win32 HWND numeric handle.' },
        titleContains: { type: 'string', description: 'Case-insensitive substring matching the window title.' },
        processName: { type: 'string', description: 'Case-insensitive substring matching processName (e.g. "notepad", "Code").' },
        action: {
          type: 'string',
          enum: ['focus', 'maximize', 'minimize', 'snap_left', 'snap_right', 'center', 'close'],
          description: 'Window operation to perform. Defaults to "focus". "close" requires confirmHighRisk: true.'
        },
        postcondition: POSTCONDITION_SCHEMA,
        healing: HEALING_SCHEMA,
        confirmHighRisk: {
          type: 'boolean',
          description: 'Set true to explicitly authorize closing a window or running in ask autonomy mode.'
        }
      },
      additionalProperties: false
    }
  },
  {
    name: 'desktop_launch_app',
    description:
      'Safely launch a Windows application, executable, or document via ShellExecute. Screens dangerous system binaries (format, regedit, diskpart, encoded PowerShell) unless confirmHighRisk is true.',
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: true
    },
    inputSchema: {
      type: 'object',
      required: ['target'],
      properties: {
        target: { type: 'string', description: 'Executable name, AppUserModelID, URL, or file path to launch (e.g. "notepad.exe", "calc.exe").' },
        arguments: { type: 'string', description: 'Optional command-line arguments string.' },
        confirmHighRisk: {
          type: 'boolean',
          description: 'Required when launching gated administrative tools or when autonomy mode is "ask".'
        }
      },
      additionalProperties: false
    }
  },
  {
    name: 'desktop_ui_tree',
    description:
      'Primary Tier-1 perception tool: reads the DPI-accurate Windows UI Automation (UIA) semantic tree for the foreground or specified window, assigning short refs (u_1, u_2, ...) with roles, names, values, states, and physical pixel bounds (Spotlighting-framed).',
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false
    },
    inputSchema: {
      type: 'object',
      properties: {
        hwnd: { type: 'number', description: 'Optional target window HWND.' },
        titleContains: { type: 'string', description: 'Optional window title substring.' },
        processName: { type: 'string', description: 'Optional processName substring.' },
        maxDepth: { type: 'integer', minimum: 1, maximum: 28, description: 'Maximum UIA traversal depth (default 8; 24 for browsers).' },
        maxElements: { type: 'integer', minimum: 10, maximum: 400, description: 'Maximum elements to collect (default 160).' },
        includeText: { type: 'boolean', description: 'Include non-interactive static Text nodes (default true).' }
      },
      additionalProperties: false
    }
  },
  {
    name: 'desktop_find_elements',
    description:
      'Fast semantic search across the Windows UIA tree by element name/value substring, controlType/role (role="Edit" also includes editable ComboBox and Document inputs supporting ValuePattern), or automationId.',
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false
    },
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Case-insensitive substring to match element name or value.' },
        role: { type: 'string', description: 'UI Automation ControlType substring (e.g. "Button", "Edit", "MenuItem").' },
        automationId: { type: 'string', description: 'UI Automation AutomationId substring.' },
        hwnd: { type: 'number', description: 'Optional target window HWND.' },
        titleContains: { type: 'string', description: 'Optional target window title substring.' },
        processName: { type: 'string', description: 'Optional target window processName substring.' },
        refresh: { type: 'boolean', description: 'Refresh UIA tree before searching (default true).' }
      },
      additionalProperties: false
    }
  },
  {
    name: 'desktop_invoke',
    description:
      'Background-safe, zero-cursor-hijack UIA InvokePattern / TogglePattern / SelectionItemPattern / ExpandCollapsePattern activation by ref (u_1) or element name, with optional coordinate click fallback.',
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false
    },
    inputSchema: {
      type: 'object',
      properties: {
        ref: { type: 'string', description: 'Cached UIA element ref (e.g. "u_3").' },
        name: { type: 'string', description: 'Element name substring if ref is omitted.' },
        fallbackClick: { type: 'boolean', description: 'Explicitly permit coordinate fallback if UIA invoke patterns are absent (default false; never uses physical mouse unless physicalMouse=true).' },
        physicalMouse: { type: 'boolean', description: 'Explicit owner-authorized physical mouse opt-in (default false).' },
        movePointer: { type: 'boolean', description: 'Move physical mouse cursor to ref before invoking (default false for zero-cursor background operation).' },
        noPhysicalMouse: { type: 'boolean', description: 'Forbid physical mouse fallback; fail with PHYSICAL_MOUSE_REQUIRED instead of touching the cursor.' },
        backgroundOnly: { type: 'boolean', description: 'Alias for noPhysicalMouse=true (background UIA pattern invocation only).' },
        requireVirtualPointer: { type: 'boolean', description: 'Fail with VIRTUAL_POINTER_REQUIRED if DI Dive identified virtual pointer overlay (di-dive-vptr-1) is unavailable.' },
        smooth: { type: 'boolean', description: 'Use straight-line minimum-jerk motion if falling back to click (default true).' },
        postcondition: POSTCONDITION_SCHEMA,
        healing: HEALING_SCHEMA,
        confirmHighRisk: { type: 'boolean', description: 'Required in "ask" autonomy mode.' }
      },
      additionalProperties: false
    }
  },
  {
    name: 'desktop_set_value',
    description:
      'Direct UIA ValuePattern text entry into an input control (instant, Unicode-safe, no focus race) with Focus+SendInput fallback and optional Enter submit.',
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false
    },
    inputSchema: {
      type: 'object',
      required: ['value'],
      properties: {
        ref: { type: 'string', description: 'Cached UIA element ref (e.g. "u_5").' },
        name: { type: 'string', description: 'Element name substring if ref is omitted.' },
        value: { type: 'string', description: 'Text value to set on the control.' },
        movePointer: { type: 'boolean', description: 'Move physical mouse cursor to ref before setting value (default false for zero-cursor background operation).' },
        noPhysicalMouse: { type: 'boolean', description: 'Forbid Focus+SendInput physical fallback; fail with PHYSICAL_MOUSE_REQUIRED if ValuePattern is unavailable.' },
        backgroundOnly: { type: 'boolean', description: 'Alias for noPhysicalMouse=true.' },
        requireVirtualPointer: { type: 'boolean', description: 'Fail with VIRTUAL_POINTER_REQUIRED if DI Dive identified virtual pointer overlay (di-dive-vptr-1) is unavailable.' },
        submit: { type: 'boolean', description: 'Press Enter after setting the value (default false).' },
        postcondition: POSTCONDITION_SCHEMA,
        healing: HEALING_SCHEMA,
        confirmHighRisk: { type: 'boolean', description: 'Required in "ask" autonomy mode.' }
      },
      additionalProperties: false
    }
  },
  {
    name: 'desktop_click',
    description:
      'Verify and click a UIA ref, element name, {captureId, x, y} screenshot pixel, or physical (x, y) coordinate. Re-resolves UIA bounds live, hit-tests via TryGetClickablePoint + 3x3 grid before input, enforces optional expect:{name,role,hwnd}, supports read-only dryRun:true probe with crosshair crop, moves in a straight minimum-jerk line with no trail, and reports honest post-click verification.',
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false
    },
    inputSchema: {
      type: 'object',
      properties: {
        ref: { type: 'string', description: 'Cached UIA ref to re-resolve live, hit-test, and click.' },
        name: { type: 'string', description: 'UIA element name substring to re-resolve live, hit-test, and click.' },
        captureId: { type: 'string', description: 'Screenshot captureId returned by desktop_screenshot; x and y are interpreted in image pixels and checked for window move/resize or pixel staleness.' },
        expect: {
          type: 'object',
          description: 'Pre-click target expectation enforced before input; refuses with TARGET_MISMATCH if element or window at the point does not match.',
          properties: {
            name: { type: 'string', description: 'Expected element name/automationId substring.' },
            role: { type: 'string', description: 'Expected UIA ControlType/role (e.g. "Button", "Edit", "ComboBox").' },
            hwnd: { type: 'number', description: 'Expected root window HWND.' }
          },
          additionalProperties: false
        },
        dryRun: { type: 'boolean', description: 'Read-only probe: run hit-test and expectation check without moving cursor or sending input, returning element, window, wouldClick, and a crosshair PNG crop.' },
        hwnd: { type: 'number', description: 'Target window HWND; refuses with TARGET_OCCLUDED if another window covers (x, y).' },
        titleContains: { type: 'string', description: 'Target window title substring for occlusion & routing verification.' },
        title: { type: 'string', description: 'Alias for titleContains.' },
        processName: { type: 'string', description: 'Optional target processName substring.' },
        cdpPort: { type: 'integer', description: 'Optional local Chromium/Electron remote debugging port for direct CDP Input.dispatchMouseEvent.' },
        targetUrlContains: { type: 'string', description: 'Optional URL substring when selecting a direct CDP page target.' },
        selector: { type: 'string', description: 'Optional CSS selector for Tier-0 Chrome CDP click.' },
        x: { type: 'integer', description: 'Physical X screen pixel coordinate (or image X when captureId is set).' },
        y: { type: 'integer', description: 'Physical Y screen pixel coordinate (or image Y when captureId is set).' },
        button: { type: 'string', enum: ['left', 'right', 'middle'], description: 'Mouse button (default "left").' },
        clicks: { type: 'integer', minimum: 1, maximum: 3, description: 'Number of clicks: 1, 2 (double), or 3 (triple).' },
        doubleClick: { type: 'boolean', description: 'Shorthand for clicks=2.' },
        smooth: { type: 'boolean', description: 'Straight-line minimum-jerk glide (default true).' },
        durationMs: { type: 'integer', minimum: 0, maximum: 2000, description: 'Glide duration in milliseconds (120-250ms default).' },
        takeoverGuard: { type: 'boolean', description: 'Abort and pause if human moves mouse during click (default true).' },
        physicalMouse: { type: 'boolean', description: 'Explicit owner-authorized physical mouse opt-in (default false; DI Dive never moves the physical mouse by default).' },
        noPhysicalMouse: { type: 'boolean', description: 'Forbid physical mouse; fail with NO_BACKGROUND_PATH / PHYSICAL_MOUSE_REQUIRED if no background path exists.' },
        backgroundOnly: { type: 'boolean', description: 'Alias for noPhysicalMouse=true.' },
        requireVirtualPointer: { type: 'boolean', description: 'Fail with VIRTUAL_POINTER_REQUIRED if DI Dive identified virtual pointer overlay (di-dive-vptr-1) is unavailable.' },
        visualHint: { type: 'boolean', description: 'Flash click-through Skydive ring at target (default true).' },
        postcondition: POSTCONDITION_SCHEMA,
        healing: HEALING_SCHEMA,
        confirmHighRisk: { type: 'boolean', description: 'Required in "ask" autonomy mode.' }
      },
      additionalProperties: false
    }
  },
  {
    name: 'desktop_move',
    description:
      'Move the virtual or physical mouse pointer in a straight minimum-jerk line (no tail, 120-250ms) to a UIA ref, {captureId, x, y}, or physical (x, y) coordinate.',
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false
    },
    inputSchema: {
      type: 'object',
      properties: {
        ref: { type: 'string', description: 'Cached UIA ref target.' },
        name: { type: 'string', description: 'UIA element name substring.' },
        captureId: { type: 'string', description: 'Screenshot captureId returned by desktop_screenshot; x and y are interpreted in capture image pixels.' },
        hwnd: { type: 'number', description: 'Optional target window HWND.' },
        titleContains: { type: 'string', description: 'Optional target window title substring.' },
        title: { type: 'string', description: 'Alias for titleContains.' },
        processName: { type: 'string', description: 'Optional target processName substring.' },
        x: { type: 'integer', description: 'Physical X pixel coordinate (or image X when captureId is set).' },
        y: { type: 'integer', description: 'Physical Y pixel coordinate (or image Y when captureId is set).' },
        smooth: { type: 'boolean', description: 'Use straight-line minimum-jerk glide (default true).' },
        durationMs: { type: 'integer', minimum: 0, maximum: 2000, description: 'Glide duration ms (120-250ms default).' },
        takeoverGuard: { type: 'boolean', description: 'Abort and pause if human moves mouse >80px (default true).' },
        virtualOnly: { type: 'boolean', description: 'Glide only DI Dive identified virtual pointer overlay (di-dive-vptr-1) without touching the physical mouse.' },
        physicalMouse: { type: 'boolean', description: 'Explicit owner-authorized physical mouse opt-in (default false).' },
        noPhysicalMouse: { type: 'boolean', description: 'Fail with PHYSICAL_MOUSE_REQUIRED instead of moving physical mouse.' },
        backgroundOnly: { type: 'boolean', description: 'Alias for noPhysicalMouse=true.' },
        requireVirtualPointer: { type: 'boolean', description: 'Fail with VIRTUAL_POINTER_REQUIRED if DI Dive virtual pointer overlay is unavailable.' },
        confirmHighRisk: { type: 'boolean', description: 'Required in "ask" autonomy mode.' }
      },
      additionalProperties: false
    }
  },
  {
    name: 'desktop_drag',
    description:
      'Straight-line click-and-drag between physical or {captureId} (fromX, fromY) and (toX, toY) coordinates or live re-resolved UIA refs (fromRef, toRef), with pre-drag hit-testing.',
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false
    },
    inputSchema: {
      type: 'object',
      properties: {
        fromRef: { type: 'string', description: 'Optional source UIA ref (re-resolved live and hit-tested).' },
        toRef: { type: 'string', description: 'Optional destination UIA ref (re-resolved live and hit-tested).' },
        captureId: { type: 'string', description: 'Screenshot captureId returned by desktop_screenshot; fromX/fromY/toX/toY are interpreted in image pixels.' },
        expect: {
          type: 'object',
          description: 'Optional pre-drag expectation enforced at start coordinate.',
          properties: {
            name: { type: 'string' },
            role: { type: 'string' },
            hwnd: { type: 'number' }
          },
          additionalProperties: false
        },
        fromExpect: {
          type: 'object',
          description: 'Optional pre-drag expectation enforced at start coordinate.',
          properties: {
            name: { type: 'string' },
            role: { type: 'string' },
            hwnd: { type: 'number' }
          },
          additionalProperties: false
        },
        toExpect: {
          type: 'object',
          description: 'Optional pre-drag expectation enforced at destination coordinate.',
          properties: {
            name: { type: 'string' },
            role: { type: 'string' },
            hwnd: { type: 'number' }
          },
          additionalProperties: false
        },
        hwnd: { type: 'number', description: 'Target window HWND; refuses with TARGET_OCCLUDED if covered at drag coordinates.' },
        titleContains: { type: 'string', description: 'Target window title substring.' },
        title: { type: 'string', description: 'Alias for titleContains.' },
        processName: { type: 'string', description: 'Optional target processName substring.' },
        cdpPort: { type: 'integer', description: 'Optional local Chromium/Electron CDP debug port for background drag.' },
        targetUrlContains: { type: 'string', description: 'Optional URL substring when selecting direct CDP target.' },
        fromX: { type: 'integer', description: 'Start physical X pixel (or image X when captureId is set).' },
        fromY: { type: 'integer', description: 'Start physical Y pixel (or image Y when captureId is set).' },
        toX: { type: 'integer', description: 'End physical X pixel (or image X when captureId is set).' },
        toY: { type: 'integer', description: 'End physical Y pixel (or image Y when captureId is set).' },
        durationMs: { type: 'integer', minimum: 20, maximum: 3000, description: 'Drag glide duration ms (default 220).' },
        physicalMouse: { type: 'boolean', description: 'Explicit owner-authorized physical mouse opt-in (default false).' },
        noPhysicalMouse: { type: 'boolean', description: 'Fail with NO_BACKGROUND_PATH / PHYSICAL_MOUSE_REQUIRED instead of moving physical mouse.' },
        backgroundOnly: { type: 'boolean', description: 'Alias for noPhysicalMouse=true.' },
        postcondition: POSTCONDITION_SCHEMA,
        healing: HEALING_SCHEMA,
        confirmHighRisk: { type: 'boolean', description: 'Required in "ask" autonomy mode.' }
      },
      additionalProperties: false
    }
  },
  {
    name: 'desktop_type',
    description:
      'Unicode-safe text typing into the active focused input via Win32 SendInput (KEYEVENTF_UNICODE) with optional select-all clearFirst and pressEnter.',
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false
    },
    inputSchema: {
      type: 'object',
      required: ['text'],
      properties: {
        text: { type: 'string', description: 'Unicode text to type.' },
        hwnd: { type: 'number', description: 'Optional target window HWND (uses CDP Input.insertText / UIA ValuePattern / Win32 Edit first without stealing focus).' },
        titleContains: { type: 'string', description: 'Optional target window title substring.' },
        title: { type: 'string', description: 'Alias for titleContains.' },
        processName: { type: 'string', description: 'Optional target processName substring.' },
        cdpPort: { type: 'integer', description: 'Optional local Chromium/Electron CDP debug port for Input.insertText.' },
        targetUrlContains: { type: 'string', description: 'Optional URL substring when selecting direct CDP target.' },
        focus: { type: 'boolean', description: 'Allow focusing the target window if no background text path exists (default false).' },
        clearFirst: { type: 'boolean', description: 'Clear existing value before inserting text (default false).' },
        pressEnter: { type: 'boolean', description: 'Press Enter after typing (default false).' },
        postcondition: POSTCONDITION_SCHEMA,
        healing: HEALING_SCHEMA,
        confirmHighRisk: { type: 'boolean', description: 'Required in "ask" autonomy mode.' }
      },
      additionalProperties: false
    }
  },
  {
    name: 'desktop_hotkey',
    description:
      'Send a multi-key keyboard shortcut chord (e.g. "Ctrl+C", "Ctrl+Shift+S", "Alt+Tab", "Win+D"). High-risk chords (Shift+Delete, Alt+F4, Win+R) are gated unless confirmHighRisk is true.',
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: false
    },
    inputSchema: {
      type: 'object',
      required: ['keys'],
      properties: {
        keys: { type: 'string', description: 'Key chord joined by "+", e.g. "Ctrl+S", "Alt+Tab", "Enter".' },
        hwnd: { type: 'number', description: 'Optional target window HWND (uses CDP Input.dispatchKeyEvent / Win32 PostMessage when possible without stealing focus).' },
        titleContains: { type: 'string', description: 'Optional target window title substring.' },
        title: { type: 'string', description: 'Alias for titleContains.' },
        processName: { type: 'string', description: 'Optional target processName substring.' },
        cdpPort: { type: 'integer', description: 'Optional local Chromium/Electron CDP debug port.' },
        targetUrlContains: { type: 'string', description: 'Optional URL substring when selecting direct CDP target.' },
        focus: { type: 'boolean', description: 'Explicitly allow focusing target window when chord cannot be dispatched in background (default false).' },
        postcondition: POSTCONDITION_SCHEMA,
        healing: HEALING_SCHEMA,
        confirmHighRisk: {
          type: 'boolean',
          description: 'Required for destructive chords (Shift+Delete, Alt+F4, Win+R) or in "ask" mode.'
        }
      },
      additionalProperties: false
    }
  },
  {
    name: 'desktop_scroll',
    description:
      'Dispatch vertical or horizontal mouse-wheel scrolling at the current cursor or a specified coordinate/UIA ref.',
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false
    },
    inputSchema: {
      type: 'object',
      properties: {
        amount: { type: 'integer', description: 'Wheel delta (negative scrolls down, positive scrolls up; default -360).' },
        horizontal: { type: 'boolean', description: 'Horizontal scroll wheel instead of vertical (default false).' },
        captureId: { type: 'string', description: 'Screenshot captureId returned by desktop_screenshot; x and y are interpreted in image pixels.' },
        expect: {
          type: 'object',
          description: 'Optional pre-scroll target expectation enforced at (x, y).',
          properties: {
            name: { type: 'string' },
            role: { type: 'string' },
            hwnd: { type: 'number' }
          },
          additionalProperties: false
        },
        hwnd: { type: 'number', description: 'Optional target window HWND; routes via Tier B.1 CDP -> B.2 UIA ScrollPattern -> B.3 Win32 WM_MOUSEWHEEL and refuses on occlusion.' },
        titleContains: { type: 'string', description: 'Optional target window title substring.' },
        title: { type: 'string', description: 'Alias for titleContains.' },
        processName: { type: 'string', description: 'Optional target processName substring.' },
        cdpPort: { type: 'integer', description: 'Optional local Chromium/Electron CDP debug port.' },
        targetUrlContains: { type: 'string', description: 'Optional URL substring when selecting direct CDP target.' },
        x: { type: 'integer', description: 'Optional physical X pixel target for background wheel/UIA scroll.' },
        y: { type: 'integer', description: 'Optional physical Y pixel target for background wheel/UIA scroll.' },
        ref: { type: 'string', description: 'Optional UIA ref to scroll over.' },
        physicalMouse: { type: 'boolean', description: 'Explicit owner-authorized physical mouse wheel opt-in (default false).' },
        noPhysicalMouse: { type: 'boolean', description: 'Forbid physical mouse wheel; fail with NO_BACKGROUND_PATH if tiers B.1-B.3 cannot scroll.' },
        backgroundOnly: { type: 'boolean', description: 'Alias for noPhysicalMouse=true.' },
        postcondition: POSTCONDITION_SCHEMA,
        healing: HEALING_SCHEMA,
        confirmHighRisk: { type: 'boolean', description: 'Required in "ask" autonomy mode.' }
      },
      additionalProperties: false
    }
  },
  {
    name: 'desktop_screenshot',
    description:
      'DPI-aware desktop, window (DWMWA_EXTENDED_FRAME_BOUNDS), or region screenshot returning a captureId for exact image-pixel clicks, 8x8 tile FNV-1a delta diff metadata, optional Set-of-Marks (SoM) badges, and deltaOnly dirty-rect cropping.',
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false
    },
    inputSchema: {
      type: 'object',
      properties: {
        hwnd: { type: 'number', description: 'Optional target window HWND.' },
        titleContains: { type: 'string', description: 'Optional target window title substring.' },
        activeWindowOnly: { type: 'boolean', description: 'Capture only the foreground window (default false).' },
        backgroundCapture: { type: 'boolean', description: 'Use Win32 PrintWindow for occluded window capture (default false).' },
        region: {
          type: 'object',
          description: 'Explicit physical screen crop region.',
          properties: {
            x: { type: 'integer' },
            y: { type: 'integer' },
            width: { type: 'integer' },
            height: { type: 'integer' }
          }
        },
        zoom: {
          type: 'object',
          description: 'Anthropic-style magnified close-up region centered around physical (x, y) returning exact captureId coordinate mapping.',
          required: ['x', 'y'],
          properties: {
            x: { type: 'integer', description: 'Center physical X pixel coordinate.' },
            y: { type: 'integer', description: 'Center physical Y pixel coordinate.' },
            width: { type: 'integer', minimum: 48, maximum: 1920, description: 'Optional crop width in physical pixels (default 320 / factor).' },
            height: { type: 'integer', minimum: 48, maximum: 1080, description: 'Optional crop height in physical pixels (default 240 / factor).' },
            factor: { type: 'number', minimum: 1, maximum: 6, description: 'Magnification factor (default 2).' }
          },
          additionalProperties: false
        },
        annotateSom: { type: 'boolean', description: 'Overlay Set-of-Marks badges from cached UIA refs (default false).' },
        deltaOnly: { type: 'boolean', description: 'Crop output image to the dirty tile bounding rectangle when partial change is detected.' },
        maxWidth: { type: 'integer', minimum: 256, maximum: 3840, description: 'Resize width ceiling in pixels (default 1280).' },
        format: { type: 'string', enum: ['jpeg', 'png'], description: 'Image format (default "jpeg").' },
        quality: { type: 'integer', minimum: 30, maximum: 100, description: 'JPEG quality 30-100 (default 82).' },
        copyToClipboard: { type: 'boolean', description: 'Also copy the captured screenshot image directly into Windows Clipboard for instant Ctrl+V paste (default false).' }
      },
      additionalProperties: false
    }
  },
  {
    name: 'desktop_vision_locate',
    description:
      'Tier-2 selective vision fallback: captures a compact crop (<= 1024px) and calls Gemini 4 Neon (gemini-4-neon) or Gemini Helium (gemini-helium) to locate exact physical screen coordinates inside non-UIA canvases, charts, or games.',
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true
    },
    inputSchema: {
      type: 'object',
      required: ['target'],
      properties: {
        target: { type: 'string', description: 'Natural-language description of the visual UI element to locate.' },
        model: { type: 'string', description: 'Override Gemini vision model (default "gemini-4-neon").' },
        fast: { type: 'boolean', description: 'Use fast Gemini Helium (gemini-helium) model.' },
        hwnd: { type: 'number', description: 'Optional target window HWND to crop before vision call.' },
        titleContains: { type: 'string', description: 'Optional target window title substring.' },
        activeWindowOnly: { type: 'boolean', description: 'Crop to active foreground window (default false).' },
        deltaOnly: { type: 'boolean', description: 'Crop to dirty region from last screenshot if available.' },
        region: {
          type: 'object',
          properties: {
            x: { type: 'integer' },
            y: { type: 'integer' },
            width: { type: 'integer' },
            height: { type: 'integer' }
          }
        },
        maxWidth: { type: 'integer', minimum: 256, maximum: 1920, description: 'Image width ceiling for vision call (default 1024).' },
        uiaHint: { type: 'string', description: 'Optional UIA context hint passed alongside the image.' },
        annotate: { type: 'boolean', description: 'Draw a Skydive visual guidance ring at the located coordinates (default false).' }
      },
      additionalProperties: false
    }
  },
  {
    name: 'desktop_annotate',
    description:
      'Draw non-activating, click-through transparent Skydive-style visual guidance overlays (glowing rings, bounding boxes, arrows, callouts, spotlights, multi-pin shapes[], or top status banners) on the Windows screen, or clear them.',
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false
    },
    inputSchema: {
      type: 'object',
      properties: {
        clear: { type: 'boolean', description: 'Clear all active visual overlays immediately.' },
        banner: { type: 'string', description: 'Top-centered instruction/status banner text.' },
        kind: { type: 'string', enum: ['ring', 'box', 'banner', 'arrow', 'callout', 'spotlight'], description: 'Overlay shape type.' },
        ref: { type: 'string', description: 'Cached UIA ref to highlight.' },
        x: { type: 'integer', description: 'Physical X coordinate.' },
        y: { type: 'integer', description: 'Physical Y coordinate.' },
        fromX: { type: 'integer', description: 'Start physical X coordinate for kind="arrow".' },
        fromY: { type: 'integer', description: 'Start physical Y coordinate for kind="arrow".' },
        toX: { type: 'integer', description: 'End physical X coordinate for kind="arrow".' },
        toY: { type: 'integer', description: 'End physical Y coordinate for kind="arrow".' },
        width: { type: 'integer', description: 'Shape width or ring diameter.' },
        height: { type: 'integer', description: 'Shape height.' },
        label: { type: 'string', description: 'Caption label next to the shape.' },
        shapes: {
          type: 'array',
          maxItems: 16,
          description: 'Optional list of multi-pin overlay shapes rendered together (ring, box, arrow, callout, spotlight, banner).',
          items: {
            type: 'object',
            properties: {
              kind: { type: 'string', enum: ['ring', 'box', 'banner', 'arrow', 'callout', 'spotlight'] },
              x: { type: 'integer' },
              y: { type: 'integer' },
              fromX: { type: 'integer' },
              fromY: { type: 'integer' },
              toX: { type: 'integer' },
              toY: { type: 'integer' },
              width: { type: 'integer' },
              height: { type: 'integer' },
              label: { type: 'string' }
            }
          }
        },
        durationMs: { type: 'integer', minimum: 150, maximum: 30000, description: 'Auto-hide duration in milliseconds (default 2500).' }
      },
      additionalProperties: false
    }
  },
  {
    name: 'desktop_clipboard',
    description:
      'Read or write Windows Unicode clipboard text. Reads are Spotlighting-framed and scanned for Indirect Prompt Injection (IPI) signals.',
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false
    },
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['get', 'set'], description: 'Clipboard action: "get" (read-only) or "set" (write). Defaults to "get".' },
        text: { type: 'string', description: 'Text to write when action is "set".' },
        confirmHighRisk: { type: 'boolean', description: 'Required for action="set" in "ask" autonomy mode.' }
      },
      additionalProperties: false
    }
  },
  {
    name: 'desktop_wait_for',
    description:
      'Poll with a bounded timeout until a matching window appears, a UIA element matches name/role/automationId, or the screen changes by at least minChangedTiles (8x8 tile delta).',
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false
    },
    inputSchema: {
      type: 'object',
      properties: {
        windowTitle: { type: 'string', description: 'Wait until a visible window title contains this substring.' },
        processName: { type: 'string', description: 'Wait until a visible window processName contains this substring.' },
        elementName: { type: 'string', description: 'Wait until a UIA element name/value contains this substring.' },
        role: { type: 'string', description: 'Optional UIA role/ControlType filter when waiting for an element.' },
        automationId: { type: 'string', description: 'Optional UIA automationId filter.' },
        visualChange: { type: 'boolean', description: 'Wait until 8x8 tile screenshot delta detects a visual change.' },
        minChangedTiles: { type: 'integer', minimum: 1, maximum: 64, description: 'Minimum changed tiles for visualChange (default 1).' },
        hwnd: { type: 'number', description: 'Optional window HWND scope.' },
        timeoutMs: { type: 'integer', minimum: 250, maximum: 60000, description: 'Maximum wait time in ms (default 10000).' },
        intervalMs: { type: 'integer', minimum: 100, maximum: 5000, description: 'Polling interval in ms (default 250).' }
      },
      additionalProperties: false
    }
  },
  {
    name: 'desktop_batch_actions',
    description:
      'Execute an atomic multi-step desktop workflow chain (focus -> invoke/click -> set_value/type -> hotkey -> sleep -> wait) in a single MCP round-trip, with up-front safety pre-validation and immediate pause/kill-switch abort.',
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: false
    },
    inputSchema: {
      type: 'object',
      required: ['steps'],
      properties: {
        steps: {
          type: 'array',
          minItems: 1,
          maxItems: 50,
          description: 'Ordered sequence of step objects ({ action/tool, ...params }).',
          items: {
            type: 'object',
            properties: {
              action: { type: 'string', description: 'Step action: launch, focus, invoke, set_value, click, move, drag, type, smart_paste, select_file, hotkey, scroll, sleep, wait, annotate, screenshot, ui_tree, find_elements, clipboard.' },
              tool: { type: 'string', description: 'Optional explicit desktop_* tool name.' },
              params: { type: 'object', description: 'Optional nested parameters object (flat step fields also accepted).' },
              usePreviousRef: { type: 'boolean', description: 'Reuse the UIA ref matched by the previous wait_for / find_elements step.' },
              ms: { type: 'integer', description: 'Duration in ms for action="sleep".' },
              verifyAfter: {
                type: 'object',
                description: 'Optional closed-loop post-condition check executed after the step completes.',
                properties: {
                  windowTitle: { type: 'string', description: 'Assert a visible window title contains this substring.' },
                  processName: { type: 'string', description: 'Assert a visible window processName contains this substring.' },
                  elementExists: { type: 'string', description: 'Assert a UIA element matching this name/value exists.' },
                  role: { type: 'string', description: 'Optional UIA role filter when checking elementExists.' },
                  valueEquals: { type: 'string', description: 'Assert control read-back value equals this string.' },
                  valueContains: { type: 'string', description: 'Assert control read-back value contains this substring.' },
                  elementAppears: { type: 'object', properties: { query: { type: 'string' }, role: { type: 'string' }, automationId: { type: 'string' } }, additionalProperties: false },
                  elementGone: { type: 'object', properties: { query: { type: 'string' }, role: { type: 'string' }, automationId: { type: 'string' } }, additionalProperties: false },
                  windowOpens: { type: 'object', properties: { title: { type: 'string' }, processName: { type: 'string' } }, additionalProperties: false },
                  screenChanged: { type: 'boolean', description: 'Assert 8x8 tile delta screenshot detects visual change.' },
                  minChangedTiles: { type: 'integer', minimum: 1, maximum: 64, description: 'Minimum changed tiles for screenChanged (default 1).' },
                  timeoutMs: { type: 'integer', minimum: 100, maximum: 30000, description: 'Post-condition timeout in ms (default 2000).' },
                  retryOnce: { type: 'boolean', description: 'Retry the step once if verification times out (skipped on irreversible actions).' }
                },
                additionalProperties: false
              },
              healing: HEALING_SCHEMA,
              consequential: { type: 'boolean', description: 'Explicitly mark step as consequential for checkpointing (never auto-repeated once completed/uncertain).' }
            }
          }
        },
        checkpoint: { type: 'boolean', description: 'Persist resumable multi-step progress in ContinuityCheckpointStore (default false).' },
        checkpointId: { type: 'string', description: 'Optional explicit checkpoint ID to create or resume.' },
        resumeCheckpointId: { type: 'string', description: 'Optional existing checkpoint ID to resume (skips already-completed steps and refuses uncertain consequential retries).' },
        healing: HEALING_SCHEMA,
        continueOnError: { type: 'boolean', description: 'Continue subsequent steps if a non-safety step fails (default false).' },
        confirmHighRisk: { type: 'boolean', description: 'Authorize high-risk steps or running in "ask" autonomy mode.' }
      },
      additionalProperties: false
    }
  },
  {
    name: 'desktop_safety',
    description:
      'Control DI Drive Break-Glass safety state (kill/off, pause, resume, set_mode), floating Skydive host-docked companion strip (dock_show, dock_hide), one-click multi-host MCP connection (connect_host, select_host), and smooth animated cursor test (cursor_demo).',
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false
    },
    inputSchema: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: [
            'status',
            'kill',
            'pause',
            'resume',
            'set_mode',
            'set_input_mode',
            'set_healing_mode',
            'set_recording_visibility',
            'clear_kill_switch',
            'dock_show',
            'dock_hide',
            'dock_collapse',
            'dock_expand',
            'dock_reset',
            'connect_host',
            'select_host',
            'cursor_demo',
            'child_session_status',
            'child_session_launch',
            'child_session_stop'
          ],
          description: 'Safety or companion action to perform (default "status"). Use "kill" for persistent cross-process hard OFF.'
        },
        mode: {
          type: 'string',
          enum: ['auto', 'ask', 'read_only'],
          description: 'Autonomy mode to set when action="set_mode" (or combined with another action).'
        },
        inputMode: {
          type: 'string',
          enum: ['no_physical_mouse', 'virtual_pointer', 'background_only', 'physical_allowed'],
          description: 'Input path mode for action="set_input_mode". "no_physical_mouse" / "virtual_pointer" forbids physical mouse takeover.'
        },
        healingMode: {
          type: 'string',
          enum: ['auto', 'recommend_only', 'off'],
          description: 'Runtime self-healing governance mode for action="set_healing_mode": "auto" (default), "recommend_only" (diagnose & log recommendations with 0 retries), or "off".'
        },
        showPointerInRecordings: {
          type: 'boolean',
          description: 'Human-only UI toggle for action="set_recording_visibility": include DI Dive virtual pointer overlay in screen recordings (WDA_NONE vs default WDA_EXCLUDEFROMCAPTURE). Agents cannot toggle this.'
        },
        requireVirtualPointer: {
          type: 'boolean',
          description: 'Require DI Dive unique visible virtual mouse pointer (di-dive-vptr-1) for actions.'
        },
        host: {
          type: 'string',
          description: 'Target AI host id ("auto", "all", "antigravity", "claude", "claude-desktop", "codex", "deepseek", "gemini-cli", "windsurf", "vscode") for dock_show, connect_host, or select_host.'
        },
        side: {
          type: 'string',
          enum: ['right', 'left'],
          description: 'Edge of the paired host window for the floating Skydive companion dock ("right" or "left").'
        },
        reason: { type: 'string', description: 'Optional human-readable reason for pausing or killing.' }
      },
      additionalProperties: false
    }
  },
  {
    name: 'desktop_browser_handoff',
    description:
      'Tier-0 Chrome Federation: probes running VionixAI Chrome Extension hubs (:17380 Antigravity, :17390 DeepSeek, :17400 Codex, :17410 Claude), advises CDP/WebMCP delegation, fetches /telemetry, or directly proxies chrome_* MCP tool calls over loopback Bearer-authenticated POST /mcp.',
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true
    },
    inputSchema: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['probe', 'advise', 'status', 'call', 'telemetry'],
          description: 'Action: "probe"/"advise"/"status" (default "advise"), "call" (execute chrome_* tool via local hub /mcp), or "telemetry" (fetch /telemetry).'
        },
        intent: { type: 'string', description: 'Optional browser task description (e.g. "read DOM", "download report", "click submit").' },
        url: { type: 'string', description: 'Optional target URL for the browser task.' },
        toolName: { type: 'string', description: 'Chrome MCP tool name when action="call" (e.g. "chrome_deep_read", "chrome_status").' },
        arguments: { type: 'object', description: 'JSON arguments forwarded to the Chrome MCP tool when action="call".' },
        preferredBrand: {
          type: 'string',
          enum: ['antigravity', 'deepseek', 'codex', 'claude'],
          description: 'Preferred VionixAI Chrome Extension hub if multiple are online.'
        },
        port: {
          type: 'integer',
          minimum: 1024,
          maximum: 65535,
          description: 'Optional exact local Chrome Extension hub port (17380, 17390, 17400, or 17410).'
        },
        postcondition: POSTCONDITION_SCHEMA,
        healing: HEALING_SCHEMA,
        timeoutMs: { type: 'integer', minimum: 100, maximum: 120000, description: 'Probe timeout in ms (default 600) or delegated call timeout (default 30000, max 120000).' }
      },
      additionalProperties: false
    }
  },
  {
    name: 'desktop_smart_paste',
    description:
      'Atomic Unicode rich-editor paste (Facebook Lexical, WhatsApp, LinkedIn, Gmail, VS Code): backs up previous Windows clipboard, optionally focuses/clicks target and clears existing text (Ctrl+A + Backspace), writes Unicode text via clipboard + Ctrl+V, optionally submits (Enter only when submit=true), and ALWAYS restores the previous clipboard in finally.',
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false
    },
    inputSchema: {
      type: 'object',
      required: ['text'],
      properties: {
        text: { type: 'string', description: 'Unicode text (including Bengali/emoji/multi-line content) to paste atomically.' },
        ref: { type: 'string', description: 'Optional cached UIA element ref to re-resolve live, hit-test, and focus before pasting.' },
        captureId: { type: 'string', description: 'Optional screenshot captureId; x and y are interpreted in capture image pixels and checked for staleness.' },
        expect: {
          type: 'object',
          description: 'Optional pre-paste target expectation enforced at (x, y) before clicking/pasting.',
          properties: {
            name: { type: 'string' },
            role: { type: 'string' },
            hwnd: { type: 'number' }
          },
          additionalProperties: false
        },
        x: { type: 'integer', description: 'Optional physical X screen pixel coordinate (or image X when captureId is set) to click before pasting.' },
        y: { type: 'integer', description: 'Optional physical Y screen pixel coordinate (or image Y when captureId is set) to click before pasting.' },
        hwnd: { type: 'number', description: 'Optional target window HWND to focus before pasting.' },
        titleContains: { type: 'string', description: 'Optional target window title substring to focus before pasting.' },
        title: { type: 'string', description: 'Alias for titleContains.' },
        processName: { type: 'string', description: 'Optional target window processName substring to focus before pasting.' },
        cdpPort: { type: 'integer', minimum: 1024, maximum: 65535, description: 'Optional direct loopback Chromium/Electron CDP port for zero-focus background insertion.' },
        targetUrlContains: { type: 'string', description: 'Optional page URL filter when using cdpPort.' },
        clearFirst: { type: 'boolean', description: 'Send Ctrl+A then Backspace before pasting (default false).' },
        submit: { type: 'boolean', description: 'Send Enter after pasting (default false; only enable when explicitly authorized).' },
        restoreClipboard: { type: 'boolean', description: 'Backup and restore the previous Windows clipboard contents after paste (default true).' },
        allowClipboardLoss: { type: 'boolean', description: 'Allow pasting even if backing up the previous clipboard failed (default false).' },
        postcondition: POSTCONDITION_SCHEMA,
        healing: HEALING_SCHEMA,
        confirmHighRisk: { type: 'boolean', description: 'Required in "ask" autonomy mode.' }
      },
      additionalProperties: false
    }
  },
  {
    name: 'desktop_select_file',
    description:
      'Automate Win32 #32770 Open/Save common file dialogs by setting the full local file path (UIA AutomationId 1148) and optionally clicking Open/Save (AutomationId 1). Strictly screened against sensitive local paths (.ssh, .aws, .env, browser/DI Dive tokens, SAM/SYSTEM).',
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false
    },
    inputSchema: {
      type: 'object',
      required: ['filePath'],
      properties: {
        filePath: { type: 'string', description: 'Absolute path to an existing local non-sensitive file to enter into the #32770 dialog.' },
        dialogTitleContains: { type: 'string', description: 'Optional case-insensitive substring matching the #32770 dialog title (e.g. "Open", "Save As").' },
        confirm: { type: 'boolean', description: 'Click the primary Open/Save button after setting the file path (default true).' },
        postcondition: POSTCONDITION_SCHEMA,
        healing: HEALING_SCHEMA,
        confirmHighRisk: { type: 'boolean', description: 'Required in "ask" autonomy mode.' }
      },
      additionalProperties: false
    }
  },
  {
    name: 'desktop_capture_system_audio',
    description:
      'Opt-in bounded WASAPI loopback capture of system playback audio (1-60s, default 10s) saved locally to stateDir/voice as loopback_*.wav (auto-pruned after 15 minutes). Auto-pauses on sensitive windows (password managers, UAC, banking/payment).',
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false
    },
    inputSchema: {
      type: 'object',
      properties: {
        durationSec: {
          type: 'integer',
          minimum: 1,
          maximum: 60,
          description: 'Bounded loopback recording duration in seconds (1-60, default 10).'
        },
        confirmHighRisk: {
          type: 'boolean',
          description: 'Required in "ask" autonomy mode.'
        }
      },
      additionalProperties: false
    }
  },
  {
    name: 'desktop_ocr_region',
    description:
      'Local offline CPU-only Windows WinRT OCR (Windows.Media.Ocr) for a window or physical screen region. Auto-pauses on sensitive windows and wraps extracted text in Spotlighting delimiters with CaMeL IPI provenance taint tracking.',
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false
    },
    inputSchema: {
      type: 'object',
      properties: {
        hwnd: { type: 'number', description: 'Optional target window HWND.' },
        titleContains: { type: 'string', description: 'Optional target window title substring.' },
        processName: { type: 'string', description: 'Optional target window processName substring.' },
        region: {
          type: 'object',
          description: 'Explicit physical screen crop region to OCR.',
          required: ['x', 'y', 'width', 'height'],
          properties: {
            x: { type: 'integer' },
            y: { type: 'integer' },
            width: { type: 'integer', minimum: 1 },
            height: { type: 'integer', minimum: 1 }
          }
        },
        language: {
          type: 'string',
          description: 'Optional BCP-47 OCR language tag (e.g. "en-US", "bn-BD"). Defaults to user profile language.'
        },
        backgroundCapture: {
          type: 'boolean',
          description: 'Use Win32 PrintWindow for occluded window capture (default false).'
        }
      },
      additionalProperties: false
    }
  },
  {
    name: 'desktop_request_confirm',
    description:
      'Display a non-bypassable physical-input-only native confirmation HUD modal (rejects synthetic LLMHF_INJECTED / LLKHF_INJECTED input events) to obtain explicit human sign-off before sensitive actions.',
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false
    },
    inputSchema: {
      type: 'object',
      required: ['title', 'detail'],
      properties: {
        title: {
          type: 'string',
          description: 'Short modal title describing the requested confirmation.'
        },
        detail: {
          type: 'string',
          description: 'Human-readable detail explaining the action requiring physical confirmation.'
        },
        riskTier: {
          type: 'string',
          enum: ['tier_b', 'tier_c'],
          description: 'Displayed risk tier badge ("tier_b" or "tier_c", default "tier_c").'
        },
        timeoutMs: {
          type: 'integer',
          minimum: 3000,
          maximum: 60000,
          description: 'Timeout in milliseconds before auto-denying (3000-60000, default 15000).'
        },
        dryRun: {
          type: 'boolean',
          description: 'Validate modal parameters and return immediately without blocking for user input (default false).'
        }
      },
      additionalProperties: false
    }
  },
  getToolSearchDefinition()
]);

const TOOLSETS = Object.freeze({
  core: Object.freeze([
    'desktop_status',
    'desktop_tool_search',
    'desktop_list_windows',
    'desktop_focus_window',
    'desktop_ui_tree',
    'desktop_find_elements',
    'desktop_invoke',
    'desktop_set_value',
    'desktop_screenshot',
    'desktop_ocr_region',
    'desktop_capture_system_audio',
    'desktop_request_confirm',
    'desktop_safety'
  ]),
  uia: Object.freeze([
    'desktop_ui_tree',
    'desktop_find_elements',
    'desktop_invoke',
    'desktop_set_value',
    'desktop_ocr_region',
    'desktop_wait_for'
  ]),
  input: Object.freeze([
    'desktop_click',
    'desktop_move',
    'desktop_drag',
    'desktop_type',
    'desktop_smart_paste',
    'desktop_hotkey',
    'desktop_scroll',
    'desktop_batch_actions'
  ]),
  vision: Object.freeze([
    'desktop_screenshot',
    'desktop_vision_locate',
    'desktop_ocr_region',
    'desktop_annotate'
  ]),
  system: Object.freeze([
    'desktop_status',
    'desktop_list_windows',
    'desktop_focus_window',
    'desktop_launch_app',
    'desktop_select_file',
    'desktop_capture_system_audio',
    'desktop_request_confirm',
    'desktop_clipboard',
    'desktop_safety'
  ]),
  federation: Object.freeze([
    'desktop_browser_handoff',
    'desktop_status'
  ])
});

function getToolsForProfile(profile = 'all') {
  if (!profile || profile === 'all') {
    return [...TOOLS];
  }
  const names = Array.isArray(profile)
    ? profile
    : String(profile)
        .split(',')
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);

  if (names.length === 0 || names.includes('all')) {
    return [...TOOLS];
  }

  const allowed = new Set();
  for (const key of names) {
    if (TOOLSETS[key]) {
      for (const t of TOOLSETS[key]) allowed.add(t);
    } else if (TOOLS.some((t) => t.name === key)) {
      allowed.add(key);
    }
  }
  if (allowed.size === 0) {
    return [...TOOLS];
  }
  return TOOLS.filter((t) => allowed.has(t.name));
}

function normalizeParams(name, rawArgs = {}) {
  const args = rawArgs && typeof rawArgs === 'object' ? { ...rawArgs } : {};

  if (args.title && !args.titleContains) {
    args.titleContains = args.title;
  }

  if (name === 'desktop_launch_app') {
    if (!args.target && args.command) args.target = args.command;
    if (!args.arguments && args.args) {
      args.arguments = Array.isArray(args.args) ? args.args.join(' ') : String(args.args);
    }
  } else if (name === 'desktop_find_elements') {
    if (!args.query && args.name) args.query = args.name;
    if (!args.role && args.controlType) args.role = args.controlType;
  } else if (name === 'desktop_set_value') {
    if (args.value === undefined && args.text !== undefined) args.value = args.text;
  } else if (name === 'desktop_hotkey') {
    if (!args.keys && args.chord) args.keys = args.chord;
  } else if (name === 'desktop_click') {
    if (args.doubleClick && !args.clicks) args.clicks = 2;
  } else if (name === 'desktop_vision_locate') {
    if (!args.target && args.description) args.target = args.description;
  } else if (name === 'desktop_safety') {
    if (!args.action && args.mode) args.action = 'set_mode';
  } else if (name === 'desktop_smart_paste') {
    if (args.ref === undefined && args.targetRef !== undefined) args.ref = args.targetRef;
    if (args.text === undefined && args.value !== undefined) args.text = args.value;
  } else if (name === 'desktop_select_file') {
    if (!args.filePath && args.path) args.filePath = args.path;
  } else if (name === 'desktop_tool_search') {
    if (args.query === undefined && args.q !== undefined) {
      args.query = args.q;
      delete args.q;
    }
    if (args.maxResults === undefined && args.limit !== undefined) {
      args.maxResults = args.limit;
      delete args.limit;
    }
  }

  return args;
}

const TOOLS_BY_NAME = new Map(TOOLS.map((t) => [t.name, t]));

function getToolByName(toolName) {
  return TOOLS_BY_NAME.get(String(toolName || '').trim()) || null;
}

function _validateSchemaValue(schema, val, fieldPath, errors) {
  if (!schema || typeof schema !== 'object') return;
  const expectedType = schema.type;
  if (expectedType === 'string') {
    if (typeof val !== 'string') {
      errors.push(`Parameter "${fieldPath}" must be a string.`);
      return;
    }
  } else if (expectedType === 'boolean') {
    if (typeof val !== 'boolean') {
      errors.push(`Parameter "${fieldPath}" must be a boolean.`);
      return;
    }
  } else if (expectedType === 'number') {
    if (typeof val !== 'number' || !Number.isFinite(val)) {
      errors.push(`Parameter "${fieldPath}" must be a finite number.`);
      return;
    }
  } else if (expectedType === 'integer') {
    if (typeof val !== 'number' || !Number.isInteger(val)) {
      errors.push(`Parameter "${fieldPath}" must be an integer.`);
      return;
    }
  } else if (expectedType === 'array') {
    if (!Array.isArray(val)) {
      errors.push(`Parameter "${fieldPath}" must be an array.`);
      return;
    }
    if (typeof schema.minItems === 'number' && val.length < schema.minItems) {
      errors.push(`Parameter "${fieldPath}" must contain at least ${schema.minItems} item(s).`);
    }
    if (typeof schema.maxItems === 'number' && val.length > schema.maxItems) {
      errors.push(`Parameter "${fieldPath}" must contain at most ${schema.maxItems} item(s).`);
    }
    if (schema.items && typeof schema.items === 'object') {
      for (let i = 0; i < val.length; i++) {
        _validateSchemaValue(schema.items, val[i], `${fieldPath}[${i}]`, errors);
      }
    }
    return;
  } else if (expectedType === 'object') {
    if (val === null || typeof val !== 'object' || Array.isArray(val)) {
      errors.push(`Parameter "${fieldPath}" must be an object.`);
      return;
    }
    _validateSchemaObject(schema, val, `${fieldPath}.`, errors);
    return;
  }

  if (Array.isArray(schema.enum) && !schema.enum.includes(val)) {
    errors.push(`Parameter "${fieldPath}" must be one of: ${schema.enum.join(', ')}.`);
  }
  if (typeof val === 'number') {
    if (typeof schema.minimum === 'number' && val < schema.minimum) {
      errors.push(`Parameter "${fieldPath}" must be >= ${schema.minimum}.`);
    }
    if (typeof schema.maximum === 'number' && val > schema.maximum) {
      errors.push(`Parameter "${fieldPath}" must be <= ${schema.maximum}.`);
    }
  }
}

function _validateSchemaObject(schema, obj, pathPrefix, errors) {
  if (!schema || typeof schema !== 'object') return;
  if (Array.isArray(schema.required)) {
    for (const reqKey of schema.required) {
      if (obj[reqKey] === undefined || obj[reqKey] === null) {
        errors.push(`Missing required parameter "${pathPrefix}${reqKey}".`);
      }
    }
  }
  const props = schema.properties && typeof schema.properties === 'object' ? schema.properties : {};
  for (const [key, propSchema] of Object.entries(props)) {
    if (obj[key] === undefined) continue;
    _validateSchemaValue(propSchema, obj[key], `${pathPrefix}${key}`, errors);
  }
}

function validateToolArgs(toolName, args = {}) {
  const name = String(toolName || '').trim();
  const tool = TOOLS_BY_NAME.get(name);
  if (!tool) {
    const msg = `Unknown tool: ${name}`;
    return { ok: false, code: -32602, unknownTool: true, error: msg, errors: [msg] };
  }
  if (args !== undefined && (args === null || typeof args !== 'object' || Array.isArray(args))) {
    const msg = `Invalid arguments for "${name}": expected a JSON object.`;
    return { ok: false, code: -32602, unknownTool: false, error: msg, errors: [msg] };
  }
  const obj = args || {};
  const errors = [];
  _validateSchemaObject(tool.inputSchema, obj, '', errors);
  if (errors.length > 0) {
    return {
      ok: false,
      code: -32602,
      unknownTool: false,
      error: `Invalid arguments for "${name}": ${errors.join(' ')}`,
      errors
    };
  }
  return { ok: true, tool, errors: [] };
}

module.exports = {
  TOOLS,
  TOOLS_BY_NAME,
  TOOLSETS,
  getToolByName,
  getToolsForProfile,
  normalizeParams,
  validateToolArgs
};
