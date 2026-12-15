import { useCallback, useEffect, useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { api } from "@/lib/api"
import { cn } from "@/lib/utils"
import type { Agent, AgentInput, CatalogInput } from "@/types/acp"
import { StatusDot } from "@/components/status-dot"
import { AgentEnvEditor } from "@/components/settings/agent-env-editor"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"

/** Select 不接受空串当值，「沿用默认」用一个占位值表示，提交时换回空串。 */
const ASK_DEFAULT = "__default__"

/** PUT 是整条替换且拒收多余字段：从现状挑出可写字段，再盖上这次的改动。 */
function toAgentInput(agent: Agent, patch: Partial<AgentInput>): AgentInput {
  return {
    name: agent.name,
    description: agent.description,
    command: agent.command,
    args: agent.args,
    env: agent.env ?? {},
    cwd: agent.cwd,
    status: agent.status,
    ...patch,
  }
}
import { Spinner } from "@/components/ui/spinner"
import { RefreshCwIcon, SearchIcon } from "lucide-react"

/**
 * 内置工具（claude / codex）的配置面，住在设置页对应分区里。
 * 记录由后端启动时预置，这里按 name 定位；配置项分四块：
 * 启动命令（可改，保存后自动重探）、环境变量、功能开关、模型与 "/" 命令的
 * 启停取舍。
 */
export function AgentToolConfig({ name }: { name: string }) {
  const { t } = useTranslation()

  const [agent, setAgent] = useState<Agent | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [probing, setProbing] = useState(false)
  const [commandQuery, setCommandQuery] = useState("")
  // 命令编辑是显式保存（其余取舍都是即点即存），草稿独立于 agent 状态。
  const [commandDraft, setCommandDraft] = useState("")
  const [argsDraft, setArgsDraft] = useState("")
  const [saving, setSaving] = useState(false)
  const [savingEnv, setSavingEnv] = useState(false)

  useEffect(() => {
    let cancelled = false
    // 放进微任务，避免在 effect 内同步 setState 触发级联渲染。
    queueMicrotask(() => {
      if (cancelled) return
      setAgent(null)
      setError(null)
      api.agents
        .list()
        .then((res) => {
          if (cancelled) return
          const hit = res.items.find((a) => a.name === name)
          if (!hit) {
            setError(t("settingsPage.tool.missing"))
            return
          }
          setAgent(hit)
          setCommandDraft(hit.command)
          setArgsDraft(hit.args.join(" "))
        })
        .catch((err: Error) => {
          if (!cancelled) setError(err.message)
        })
    })
    return () => {
      cancelled = true
    }
  }, [name, t])

  const probe = useCallback(async (id: number) => {
    setProbing(true)
    setError(null)
    try {
      setAgent(await api.agents.probe(id))
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setProbing(false)
    }
  }, [])

  /** 命令/参数保存后自动重探：能力清单跟着新命令走，不留旧缓存。 */
  async function saveCommand() {
    if (!agent) return
    setSaving(true)
    setError(null)
    try {
      const updated = await api.agents.update(
        agent.id,
        toAgentInput(agent, {
          command: commandDraft.trim(),
          args: argsDraft.trim() === "" ? [] : argsDraft.trim().split(/\s+/),
        })
      )
      setAgent(updated)
      toast.success(t("settingsPage.tool.saved"))
      void probe(updated.id)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setSaving(false)
    }
  }

  /**
   * 环境变量只在拉起子进程时读：保存后新开的会话生效，已在跑的不变。
   * 后端更新时已自带一次后台重探，这里不再同步等它。
   */
  async function saveEnv(env: Record<string, string>) {
    if (!agent) return
    setSavingEnv(true)
    setError(null)
    try {
      setAgent(await api.agents.update(agent.id, toAgentInput(agent, { env })))
      toast.success(t("settingsPage.agentEnv.saved"))
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setSavingEnv(false)
    }
  }

  /** 全部配置取舍走同一条通道：提交补丁、整体替换 agent、统一报错。 */
  async function mutateCatalog(input: CatalogInput) {
    if (!agent) return
    try {
      setAgent(await api.agents.updateCatalog(agent.id, input))
    } catch (err) {
      setError((err as Error).message)
    }
  }

  // 清单最多几十条，直接过滤，不值得 memo。
  const query = commandQuery.trim().toLowerCase()
  const filteredCommands = (agent?.commands ?? []).filter(
    (c) =>
      !query ||
      c.name.toLowerCase().includes(query) ||
      (c.description ?? "").toLowerCase().includes(query)
  )

  if (!agent) {
    return (
      <div className="flex flex-col gap-4">
        {error ? (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : (
          <>
            <Skeleton className="h-24 w-full" />
            <Skeleton className="h-48 w-full" />
          </>
        )}
      </div>
    )
  }

  const enabledModels = agent.models.filter((m) => !m.disabled).length
  const enabledCommands = agent.commands.filter((c) => !c.disabled).length
  const askModel = agent.models.find((m) => m.id === agent.askModel)
  // 深度清单随模型变（codex），与后端 Agent.EffortsFor 同一口径：选中模型
  // 有自己的清单就用它，否则退回骨架里默认模型那份。
  const askEfforts = askModel?.efforts?.length
    ? askModel.efforts
    : (agent.skeleton?.efforts ?? [])
  // 快速模式被关掉或 runtime 不支持时，协作会话也拨不了，选项不出现。
  // 快速模式被关掉时协作会话也拨不了，选项不出现。支持位随模型变（codex 的
  // 自定义 provider 默认模型没有、gpt 系才有），与后端 Agent.FastFor 同口径。
  const showAskFast = agent.fastPolicy !== "off"
  const askFastSupported =
    askModel?.fast ?? agent.skeleton?.fastSupported === true
  const askFastLabel =
    agent.askFast === "on"
      ? t("agents.detail.askFastOn")
      : agent.askFast === "off"
        ? t("agents.detail.askFastOff")
        : t("agents.detail.askDefault")
  const askModelLabel = agent.askModel
    ? askModel?.alias || askModel?.name || agent.askModel
    : undefined
  const commandDirty =
    commandDraft.trim() !== agent.command ||
    argsDraft.trim() !== agent.args.join(" ")

  return (
    <div className="flex flex-col gap-4">
      {error ? (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}

      {/* 启动命令：身份状态 + 可编辑的命令与参数。 */}
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <StatusDot
              tone={agent.status === "error" ? "destructive" : "muted"}
            />
            <CardTitle>{agent.name}</CardTitle>
            {agent.flavor ? (
              <Badge variant="secondary" className="uppercase">
                {agent.flavor}
              </Badge>
            ) : null}
            <Button
              size="sm"
              variant="outline"
              className="ml-auto"
              disabled={probing}
              onClick={() => void probe(agent.id)}
            >
              {probing ? (
                <Spinner className="size-3.5" data-icon="inline-start" />
              ) : (
                <RefreshCwIcon data-icon="inline-start" />
              )}
              {t("agents.detail.probe")}
            </Button>
          </div>
          <CardDescription>
            {t("settingsPage.tool.commandHint")}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <div className="flex items-center gap-2">
            <Input
              value={commandDraft}
              onChange={(e) => setCommandDraft(e.target.value)}
              placeholder={t("settingsPage.tool.commandPlaceholder")}
              className="font-mono text-sm"
            />
            <Input
              value={argsDraft}
              onChange={(e) => setArgsDraft(e.target.value)}
              placeholder={t("settingsPage.tool.argsPlaceholder")}
              className="w-56 font-mono text-sm"
            />
            <Button
              size="sm"
              disabled={saving || !commandDirty || commandDraft.trim() === ""}
              onClick={() => void saveCommand()}
            >
              {saving ? (
                <Spinner className="size-3.5" data-icon="inline-start" />
              ) : null}
              {t("settingsPage.tool.save")}
            </Button>
          </div>
          {agent.lastError ? (
            <p className="text-sm text-destructive">{agent.lastError}</p>
          ) : null}
        </CardContent>
      </Card>

      <AgentEnvEditor
        env={agent.env ?? {}}
        saving={savingEnv}
        onSave={(env) => void saveEnv(env)}
      />

      {/* 功能开关：工具级取舍（如是否允许快速模式）。 */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">
            {t("agents.detail.features")}
          </CardTitle>
        </CardHeader>
        <CardContent>
          <label className="flex cursor-default items-center gap-3 rounded-md px-2 py-1.5 hover:bg-muted">
            <Checkbox
              checked={agent.fastPolicy !== "off"}
              onCheckedChange={(checked) =>
                void mutateCatalog({
                  fastPolicy: checked === true ? "on" : "off",
                })
              }
            />
            <span className="text-sm">{t("agents.detail.fastPolicy")}</span>
            <span className="ml-auto max-w-80 truncate text-xs text-muted-foreground">
              {t("agents.detail.fastPolicyHint")}
            </span>
          </label>
        </CardContent>
      </Card>

      {/* AI 协作（adr-022）：别的 AI 经 /api/ask 问这个工具时用什么模型、
          思考深度与快速模式。那种会话没有人在界面上挑，只能在这里预先定好。 */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">
            {t("agents.detail.askTitle")}
          </CardTitle>
          <CardDescription>{t("agents.detail.askDesc")}</CardDescription>
        </CardHeader>
        <CardContent
          className={cn(
            "grid gap-3",
            showAskFast ? "sm:grid-cols-3" : "sm:grid-cols-2"
          )}
        >
          <Field>
            <FieldLabel htmlFor={`ask-model-${agent.id}`}>
              {t("agents.detail.askModel")}
            </FieldLabel>
            <Select
              value={agent.askModel || ASK_DEFAULT}
              onValueChange={(v) => {
                if (typeof v !== "string") return
                void mutateCatalog({ askModel: v === ASK_DEFAULT ? "" : v })
              }}
            >
              <SelectTrigger id={`ask-model-${agent.id}`} className="w-full">
                {/* Base UI 的 SelectValue 默认渲染原始值，占位值与模型 id
                    都不该直接露给人看，标签自己给。 */}
                <SelectValue>
                  {askModelLabel ?? t("agents.detail.askDefault")}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ASK_DEFAULT}>
                  {t("agents.detail.askDefault")}
                </SelectItem>
                {agent.models
                  .filter((m) => !m.disabled)
                  .map((m) => (
                    <SelectItem key={m.id} value={m.id}>
                      {m.alias || m.name}
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
          </Field>
          <Field>
            <FieldLabel htmlFor={`ask-effort-${agent.id}`}>
              {t("agents.detail.askEffort")}
            </FieldLabel>
            <Select
              value={agent.askEffort || ASK_DEFAULT}
              disabled={askEfforts.length === 0 && !agent.askEffort}
              onValueChange={(v) => {
                if (typeof v !== "string") return
                void mutateCatalog({ askEffort: v === ASK_DEFAULT ? "" : v })
              }}
            >
              <SelectTrigger id={`ask-effort-${agent.id}`} className="w-full">
                <SelectValue>
                  {agent.askEffort || t("agents.detail.askDefault")}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ASK_DEFAULT}>
                  {t("agents.detail.askDefault")}
                </SelectItem>
                {askEfforts.map((e) => (
                  <SelectItem key={e} value={e}>
                    {e}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {askEfforts.length === 0 ? (
              <FieldDescription>
                {t("agents.detail.askEffortNone")}
              </FieldDescription>
            ) : null}
          </Field>
          {showAskFast ? (
            <Field>
              <FieldLabel htmlFor={`ask-fast-${agent.id}`}>
                {t("agents.detail.askFast")}
              </FieldLabel>
              <Select
                value={agent.askFast || ASK_DEFAULT}
                disabled={!askFastSupported && !agent.askFast}
                onValueChange={(v) => {
                  if (v !== "on" && v !== "off" && v !== ASK_DEFAULT) return
                  void mutateCatalog({ askFast: v === ASK_DEFAULT ? "" : v })
                }}
              >
                <SelectTrigger id={`ask-fast-${agent.id}`} className="w-full">
                  <SelectValue>{askFastLabel}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ASK_DEFAULT}>
                    {t("agents.detail.askDefault")}
                  </SelectItem>
                  <SelectItem value="on">
                    {t("agents.detail.askFastOn")}
                  </SelectItem>
                  <SelectItem value="off">
                    {t("agents.detail.askFastOff")}
                  </SelectItem>
                </SelectContent>
              </Select>
              {askFastSupported ? null : (
                <FieldDescription>
                  {t("agents.detail.askFastNone")}
                </FieldDescription>
              )}
            </Field>
          ) : null}
        </CardContent>
      </Card>

      {/* 模型勾选：决定哪些出现在模型下拉里。 */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">
            {t("agents.detail.models")}
          </CardTitle>
          <CardDescription>
            {t("agents.detail.enabledCount", {
              enabled: enabledModels,
              total: agent.models.length,
            })}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-1">
          {agent.models.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {t("agents.detail.noData")}
            </p>
          ) : (
            agent.models.map((m) => (
              <label
                key={m.id}
                className="flex cursor-default items-center gap-3 rounded-md px-2 py-1.5 hover:bg-muted"
              >
                <Checkbox
                  checked={!m.disabled}
                  onCheckedChange={(checked) =>
                    void mutateCatalog({
                      models: [{ key: m.id, disabled: checked !== true }],
                    })
                  }
                />
                <span className="text-sm">{m.name}</span>
                <span className="font-mono text-xs text-muted-foreground">
                  {m.id}
                </span>
                {/* 别名：显示在所有模型下拉里，留空用原名。失焦保存。 */}
                <Input
                  defaultValue={m.alias ?? ""}
                  placeholder={t("agents.detail.aliasPlaceholder")}
                  className="ml-auto h-7 w-36 text-xs"
                  onClick={(e) => e.preventDefault()}
                  onBlur={(e) => {
                    const alias = e.target.value.trim()
                    if (alias !== (m.alias ?? "")) {
                      void mutateCatalog({
                        // 必须带上当前 disabled，后端按整条覆盖。
                        models: [
                          { key: m.id, disabled: m.disabled ?? false, alias },
                        ],
                      })
                    }
                  }}
                />
              </label>
            ))
          )}
        </CardContent>
      </Card>

      {/* 命令勾选：决定哪些出现在 "/" 补全里。禁用不影响 agent 侧能力。 */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">
            {t("agents.detail.commands")}
          </CardTitle>
          <CardDescription>
            {t("agents.detail.enabledCount", {
              enabled: enabledCommands,
              total: agent.commands.length,
            })}
            {" · "}
            {t("agents.detail.commandsHint")}
          </CardDescription>
          <div className="flex items-center gap-2 pt-1">
            <div className="relative flex-1">
              <SearchIcon className="absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={commandQuery}
                placeholder={t("agents.detail.searchCommands")}
                className="h-8 pl-8 text-sm"
                onChange={(e) => setCommandQuery(e.target.value)}
              />
            </div>
            <Button
              size="sm"
              variant="outline"
              onClick={() =>
                void mutateCatalog({
                  commands: filteredCommands.map((c) => ({
                    key: c.name,
                    disabled: false,
                  })),
                })
              }
            >
              {t("agents.detail.enableAll")}
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() =>
                void mutateCatalog({
                  commands: filteredCommands.map((c) => ({
                    key: c.name,
                    disabled: true,
                  })),
                })
              }
            >
              {t("agents.detail.disableAll")}
            </Button>
          </div>
        </CardHeader>
        <CardContent className="flex max-h-96 flex-col gap-0.5 overflow-y-auto">
          {filteredCommands.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {t("agents.detail.noData")}
            </p>
          ) : (
            filteredCommands.map((c) => (
              <label
                key={c.name}
                className="flex cursor-default items-center gap-3 rounded-md px-2 py-1.5 hover:bg-muted"
              >
                <Checkbox
                  checked={!c.disabled}
                  onCheckedChange={(checked) =>
                    void mutateCatalog({
                      commands: [{ key: c.name, disabled: checked !== true }],
                    })
                  }
                />
                <span className="shrink-0 font-mono text-sm">/{c.name}</span>
                {c.description ? (
                  <span className="truncate text-xs text-muted-foreground">
                    {c.description}
                  </span>
                ) : null}
              </label>
            ))
          )}
        </CardContent>
      </Card>
    </div>
  )
}
