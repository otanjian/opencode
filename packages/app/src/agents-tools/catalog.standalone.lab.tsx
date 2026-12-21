import { createSignal, Show } from "solid-js"
import { DialogLabRuntime } from "@/lab/dialog-runtime"
import type { Platform } from "@/runtime/platform/platform"
import type { RsmAgentCatalog, RsmSapStatus, RsmStatus, RsmWorkbench } from "@/runtime/platform/rsm"
import { Tabs } from "@opencode/ui/tabs"
import { CatalogTabs } from "./route"

export default { title: "Agent directory", id: "agent-directory" }

function TeamCatalog(props: {
  sap?: boolean
  showcase?: boolean
  permissions?: boolean
  section?: "agents" | "skills" | "tools"
}) {
  const teams = ["North", "South"].map((name) => ({ id: name, name, code: name }))
  let team = teams[0]!
  let notify = (_value: RsmStatus) => {}

  let access: "loading" | "ready" | "denied" = props.permissions ? "loading" : "ready"

  const status = (): RsmStatus => ({
    origin: "https://workbench.example",
    enabled: true,
    phase: "signed-in",
    tenants: teams,
    tenantId: team.id,
    permission: { status: "verified", tenantId: team.id, permissions: [], authorizationMode: null },
    modelSync: false,
    model: { status: "idle" },
    launchPermissions:
      access === "loading"
        ? undefined
        : [...installed].map((id) => ({ id, status: access === "denied" ? "forbidden" : "ready" })),
    account: {
      userId: "one",
      username: "member",
      displayName: "Member",
      isPlatformAdmin: false,
      mustChangePassword: false,
    },
    failure: null,
    remoteLogoutUnconfirmed: false,
  })

  const snapshot = async () => status()

  const installed = new Set<string>(
    props.showcase ? ["产品研发管家", "经营分析参谋"] : props.permissions ? ["Auditor", "Planner"] : [],
  )

  const [opened, setOpened] = createSignal<string[]>([])
  const [reads, setReads] = createSignal(0)
  const attempts = new Set<string>()
  let library: "syncing" | "synced" | "refreshing" | "updated" = "syncing"
  let changed = (_section: "skills" | "tools") => {}

  let sapListener = (_state: RsmSapStatus) => {}

  let sap: RsmSapStatus = {
    scope: "lab",
    component: "none" as const,
    legacy: false,
    restartRequired: false,
    settings: {
      enabled: false,
      configured: false,
      agents: [],
    },
    servers: [
      { id: "abap", status: "stopped" },
      { id: "pyrfc", status: "stopped" },
    ],
  }

  const sapSnapshot = async () => sap

  const platform: Platform = {
    platform: "web",
    openExternal() {},
    restart: async () => {},
    notify: async () => {},
    rsm: {
      status: snapshot,
      agentAction: async ({ id, action }) => {
        if (id === "Planner" && action === "install" && !attempts.has(id)) {
          attempts.add(id)

          return { status: "unavailable" }
        }

        if (action === "install") {
          installed.add(id)
          notify(status())

          if (props.sap) {
            sap = { ...sap, issue: "network" }
            sapListener(sap)
          }
        }

        return installed.has(id) ? { status: "ready", localId: "native-" + id, server: "lab" } : { status: "missing" }
      },
      agentAvatar: async () => null,
      onCatalogChanged(listener) {
        changed = listener

        return () => {
          changed = () => {}
        }
      },
      agentCatalog: async (refresh): Promise<RsmAgentCatalog> => {
        setReads((count) => count + 1)

        if (refresh === "skills") library = "refreshing"

        if (team !== teams[0])
          return { status: "ready", skills: { status: "ready", items: [] }, tools: { status: "forbidden", items: [] } }

        return {
          status: "ready",
          skills: {
            status: library === "refreshing" ? "refreshing" : "ready",
            items: [
              ...(library !== "updated"
                ? [
                    {
                      id: "local:invoice",
                      name: "Invoice review",
                      description: "Check invoice totals and tax rates.",
                      source: "shared" as const,
                      state: library === "syncing" ? ("syncing" as const) : ("synced" as const),
                    },
                  ]
                : []),
              {
                id: "builtin:docx",
                name: "Word documents",
                description: "Read and update documents.",
                source: "public_builtin",
                state: "catalog-only",
              },
            ],
          },
          tools: {
            status: "ready",
            items: [
              { id: "builtin:read", name: "Read", description: "Inspect files in the workspace.", explicit: false },
              {
                id: "mcp:reports:query",
                name: "Query reports",
                description: "Find monthly reports by date.",
                explicit: true,
              },
            ],
          },
        }
      },
      setServer: snapshot,
      login: snapshot,
      logout: snapshot,
      cancelLogin: snapshot,
      revalidate: snapshot,
      refreshModel: snapshot,
      selectTenant: snapshot,
      onChanged(listener) {
        notify = listener

        return () => {
          notify = () => {}
        }
      },
      sapStatus: sapSnapshot,
      testSapConnection: async () => "failed",
      setSapConfig: sapSnapshot,
      controlSap: async (_scope, action) => {
        const configured = action !== "uninstall"
        sap = {
          ...sap,
          component: configured ? "managed" : "none",
          issue: undefined,
          settings: { ...sap.settings, configured },
          servers: sap.servers.map((item) => ({
            ...item,
            status: action === "retry" || action === "start" ? "running" : "stopped",
          })),
        }
        sapListener(sap)

        return sap
      },
      onSapChanged: (listener) => {
        sapListener = listener

        return () => {
          sapListener = () => {}
        }
      },
      listWorkbench: async (): Promise<RsmWorkbench> => ({
        status: "ready",
        installed: [...installed],
        agents:
          team === teams[0]
            ? props.showcase
              ? (
                  [
                    [
                      "智能办公助理",
                      "随时协助处理日常办公事务，整理资料、起草文档，让工作更轻松。",
                      ["办公", "知识管理"],
                    ],
                    ["研发折旧共享", "", []],
                    [
                      "银行流水双向核对智能体",
                      "多银行流水识别（含图片 OCR），账面与流水双向匹配、完整性校验与差异报告。",
                      ["审计", "银行流水核对"],
                    ],
                    [
                      "银行流水核对一体化智能体",
                      "平台服务器端直连时序数据库取账面，支持多银行流水识别、表头核验、双向核对与差异补充。",
                      ["审计", "银行流水核对", "私有智能体", "OCR提效", "步骤节点"],
                    ],
                    [
                      "产品研发管家",
                      "统一管理缺陷、需求、迭代计划与个人周报，一句话登记，自动补全字段并标注来源。",
                      ["产品研发", "需求管理"],
                    ],
                    ["经营分析参谋", "先给结论，再归因，最后给建议。让每个关键数字都有口径、有依据。", ["数据分析"]],
                    [
                      "客户需求方案顾问",
                      "分析录音、会议纪要与客户需求，通过专业追问补齐信息，形成适用的智能体方案。",
                      ["方案设计", "需求分析"],
                    ],
                    ["企业场景规划顾问", "围绕真实业务与工作资料，识别高价值、易落地的智能体应用场景。", ["企业调研"]],
                    ["企业知识官", "依据企业知识库与可核验来源作答，每个结论都附有依据。", ["知识管理"]],
                  ] satisfies [string, string, string[]][]
                ).map(([name, description, tags]) => ({
                  id: name,
                  name,
                  description,
                  avatar: null,
                  tags,
                  canChat: true,
                }))
              : (props.sap ? ["SAP Assistant"] : ["Auditor", "Planner"]).map((name) => ({
                  sap: props.sap,
                  id: name,
                  name,
                  description: "",
                  avatar: null,
                  tags: [name === "Auditor" ? "Audit" : "Planning", "Shared"],
                  canChat: !props.permissions || name !== "Auditor",
                }))
            : [],
      }),
    },
  }

  return (
    <DialogLabRuntime platform={platform}>
      <Show when={props.permissions}>
        <button
          onClick={() => {
            access = "ready"
            notify(status())
          }}
        >
          Allow launch
        </button>
        <button
          onClick={() => {
            access = "denied"
            notify(status())
          }}
        >
          Deny launch
        </button>
        <button
          onClick={() => {
            access = "loading"
            notify(status())
          }}
        >
          Load permissions
        </button>
      </Show>
      <Show when={!props.showcase}>
        <button
          onClick={() => {
            team = teams[1]!
            notify(status())
          }}
        >
          Switch team
        </button>
      </Show>
      <Show when={props.section === "skills"}>
        <output aria-label="Catalog reads">{reads()}</output>
        <button
          onClick={() => {
            library = library === "syncing" ? "synced" : "updated"
            changed("skills")
          }}
        >
          Complete sync
        </button>
      </Show>
      <Tabs variant="line" defaultValue={props.section ?? "agents"}>
        <CatalogTabs
          openDraft={async (binding) => {
            setOpened((list) => [...list, binding.localId])

            return true
          }}
        />
      </Tabs>
      <output>{opened().join(",")}</output>
    </DialogLabRuntime>
  )
}

export const Sap = { render: () => <TeamCatalog sap /> }

export const Teams = { render: () => <TeamCatalog /> }

export const Showcase = { render: () => <TeamCatalog showcase /> }

export const Permissions = { render: () => <TeamCatalog permissions /> }

export const Skills = { render: () => <TeamCatalog section="skills" /> }

export const Tools = { render: () => <TeamCatalog section="tools" /> }
