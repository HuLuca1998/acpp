import { useState } from "react"
import { useTranslation } from "react-i18next"
import { PlusIcon, Trash2Icon } from "lucide-react"

import { Hint } from "@/components/hint"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"

interface Row {
  /** 行的稳定 key：删中间一行时，后面的输入框不能因为下标挪位而串值。 */
  id: number
  key: string
  value: string
}

let nextRowId = 0

function toRows(env: Record<string, string>): Row[] {
  return Object.keys(env)
    .sort()
    .map((key) => ({ id: nextRowId++, key, value: env[key] }))
}

/** 空键空值的行是「点了添加还没填」，不算内容，保存时丢掉。 */
function toEnv(rows: Row[]): Record<string, string> {
  const env: Record<string, string> = {}
  for (const r of rows) {
    const key = r.key.trim()
    if (key === "" && r.value === "") continue
    env[key] = r.value
  }
  return env
}

function sameEnv(a: Record<string, string>, b: Record<string, string>) {
  const ka = Object.keys(a)
  return ka.length === Object.keys(b).length && ka.every((k) => b[k] === a[k])
}

/**
 * agent 子进程的附加环境变量（如 NO_PROXY）。
 *
 * 这一栏的存在理由：env 只影响**之后拉起**的进程，界面上又一直看不到，
 * 曾经有一条写死的 NO_PROXY 在模型代理换机器后让 codex 全部走进系统代理、
 * 回空 502，却无从查起。所以说明文案要讲清「新开会话才生效」。
 *
 * shadcn 没有键值对编辑器，这里用 Input + Button 组合；显式保存（与启动
 * 命令一致），因为改一个字符就提交会把半截的变量名写进库里。
 */
export function AgentEnvEditor({
  env,
  saving,
  onSave,
}: {
  env: Record<string, string>
  saving: boolean
  onSave: (env: Record<string, string>) => void
}) {
  const { t } = useTranslation()
  const [rows, setRows] = useState<Row[]>(() => toRows(env))
  // 保存成功后父组件传入新的 env：以它为准重置草稿（渲染期比对，免 effect）。
  // 按内容比不按引用：重探、勾选模型也会换掉整条 agent，那时 env 没变，
  // 不能把用户没保存的草稿冲掉。
  const [baseline, setBaseline] = useState(env)
  if (!sameEnv(baseline, env)) {
    setBaseline(env)
    setRows(toRows(env))
  }

  const draft = toEnv(rows)
  const keys = rows.map((r) => r.key.trim()).filter((k) => k !== "")
  const duplicate = keys.find((k, i) => keys.indexOf(k) !== i)
  const missingKey = rows.some((r) => r.key.trim() === "" && r.value !== "")
  const invalid = duplicate
    ? t("settingsPage.agentEnv.duplicate", { key: duplicate })
    : missingKey
      ? t("settingsPage.agentEnv.missingKey")
      : null
  const dirty = !sameEnv(draft, env)

  function patch(id: number, field: "key" | "value", value: string) {
    setRows((prev) =>
      prev.map((r) => (r.id === id ? { ...r, [field]: value } : r))
    )
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">
          {t("settingsPage.agentEnv.title")}
        </CardTitle>
        <CardDescription>{t("settingsPage.agentEnv.hint")}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-2">
        {rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {t("settingsPage.agentEnv.empty")}
          </p>
        ) : null}
        {rows.map((r) => (
          <div key={r.id} className="flex items-center gap-2">
            <Input
              value={r.key}
              onChange={(e) => patch(r.id, "key", e.target.value)}
              placeholder={t("settingsPage.agentEnv.keyPlaceholder")}
              aria-label={t("settingsPage.agentEnv.keyPlaceholder")}
              className="w-56 font-mono text-sm"
              spellCheck={false}
            />
            <Input
              value={r.value}
              onChange={(e) => patch(r.id, "value", e.target.value)}
              placeholder={t("settingsPage.agentEnv.valuePlaceholder")}
              aria-label={t("settingsPage.agentEnv.valuePlaceholder")}
              className="font-mono text-sm"
              spellCheck={false}
            />
            <Hint label={t("settingsPage.agentEnv.remove")}>
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={t("settingsPage.agentEnv.remove")}
                className="text-muted-foreground hover:text-destructive"
                onClick={() =>
                  setRows((prev) => prev.filter((x) => x.id !== r.id))
                }
              >
                <Trash2Icon />
              </Button>
            </Hint>
          </div>
        ))}
        {invalid ? <p className="text-sm text-destructive">{invalid}</p> : null}
        <div className="flex items-center gap-2 pt-1">
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              setRows((prev) => [
                ...prev,
                { id: nextRowId++, key: "", value: "" },
              ])
            }
          >
            <PlusIcon data-icon="inline-start" />
            {t("settingsPage.agentEnv.add")}
          </Button>
          <Button
            size="sm"
            className="ml-auto"
            disabled={saving || !dirty || invalid !== null}
            onClick={() => onSave(draft)}
          >
            {saving ? (
              <Spinner className="size-3.5" data-icon="inline-start" />
            ) : null}
            {t("settingsPage.tool.save")}
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}
