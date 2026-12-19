"use client";

import React, { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";

import { ActionButton } from "@/components/ui/action-button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
} from "@/components/ui/card";
import { CardHeading } from "@/components/topics/CardHeading";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { toast } from "@/components/ui/sonner";
import { useTranslation } from "@/lib/i18n/client";

import { useTRPC } from "@karakeep/shared-react/trpc";

import { formatUsd, formatViDateTime } from "./utils";

function TableWrap({ children }: { children: React.ReactNode }) {
  return <div className="overflow-x-auto rounded-md border">{children}</div>;
}

function Row({ children }: { children: React.ReactNode }) {
  return <tr className="border-t">{children}</tr>;
}

function Cell({
  children,
  className = "",
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return <td className={`px-3 py-2 align-top ${className}`}>{children}</td>;
}

function Head({ children }: { children?: React.ReactNode }) {
  return (
    <th className="bg-muted/50 px-3 py-2 text-left font-medium">{children}</th>
  );
}

export function TopicAdminView() {
  const { t } = useTranslation();
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const [budgetInput, setBudgetInput] = useState("");
  const [priceModel, setPriceModel] = useState("");
  const [priceIn, setPriceIn] = useState("");
  const [priceOut, setPriceOut] = useState("");
  const [srcName, setSrcName] = useState("");
  const [srcCost, setSrcCost] = useState("");
  const [blockDomain, setBlockDomain] = useState("");
  const [channelId, setChannelId] = useState("");
  const [channelTitle, setChannelTitle] = useState("");
  const [month, setMonth] = useState(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
  });

  const overview = useQuery(trpc.topicAdmin.overview.queryOptions());
  const health = useQuery(trpc.topicAdmin.health.queryOptions());
  const budget = useQuery(trpc.topicAdmin.budget.queryOptions());
  const users = useQuery(trpc.topicAdmin.users.queryOptions());
  const sourceConfigs = useQuery(trpc.topicAdmin.sourceConfigs.queryOptions());
  const modelPrices = useQuery(trpc.topicAdmin.modelPrices.queryOptions());
  const sourcePrices = useQuery(trpc.topicAdmin.sourcePrices.queryOptions());
  const blocklist = useQuery(trpc.topicAdmin.blocklist.queryOptions());
  const channels = useQuery(trpc.topicAdmin.channels.queryOptions());
  const usage = useQuery(
    trpc.topicAdmin.usage.queryOptions({ month, limit: 200 }),
  );
  const auditLogs = useQuery(
    trpc.topicAdmin.auditLogs.queryOptions({ limit: 100 }),
  );
  const analytics = useQuery(trpc.topicAdmin.analyticsSummary.queryOptions());

  const invalidateAll = () => {
    for (const p of [
      trpc.topicAdmin.overview.pathFilter(),
      trpc.topicAdmin.budget.pathFilter(),
      trpc.topicAdmin.users.pathFilter(),
      trpc.topicAdmin.sourceConfigs.pathFilter(),
      trpc.topicAdmin.modelPrices.pathFilter(),
      trpc.topicAdmin.sourcePrices.pathFilter(),
      trpc.topicAdmin.blocklist.pathFilter(),
      trpc.topicAdmin.channels.pathFilter(),
      trpc.topicAdmin.usage.pathFilter(),
      trpc.topicAdmin.auditLogs.pathFilter(),
    ]) {
      queryClient.invalidateQueries(p);
    }
  };
  const onErr = (err: { message: string }) =>
    toast({ description: err.message, variant: "destructive" });

  const setBudget = useMutation(
    trpc.topicAdmin.setBudget.mutationOptions({
      onSuccess: () => {
        toast({ description: t("topicAdmin.budget_saved") });
        setBudgetInput("");
        invalidateAll();
      },
      onError: onErr,
    }),
  );
  const setRole = useMutation(
    trpc.topicAdmin.setUserRole.mutationOptions({
      onSuccess: () => {
        toast({ description: t("topicAdmin.role_saved") });
        invalidateAll();
      },
      onError: onErr,
    }),
  );
  const setSourceConfig = useMutation(
    trpc.topicAdmin.setSourceConfig.mutationOptions({
      onSuccess: () => {
        toast({ description: t("topicAdmin.source_saved") });
        invalidateAll();
      },
      onError: onErr,
    }),
  );
  const setModelPrice = useMutation(
    trpc.topicAdmin.setModelPrice.mutationOptions({
      onSuccess: () => {
        toast({ description: t("topicAdmin.price_saved") });
        setPriceModel("");
        setPriceIn("");
        setPriceOut("");
        invalidateAll();
      },
      onError: onErr,
    }),
  );
  const deleteModelPrice = useMutation(
    trpc.topicAdmin.deleteModelPrice.mutationOptions({
      onSuccess: invalidateAll,
      onError: onErr,
    }),
  );
  const setSourcePrice = useMutation(
    trpc.topicAdmin.setSourcePrice.mutationOptions({
      onSuccess: () => {
        toast({ description: t("topicAdmin.price_saved") });
        setSrcName("");
        setSrcCost("");
        invalidateAll();
      },
      onError: onErr,
    }),
  );
  const addBlock = useMutation(
    trpc.topicAdmin.addBlock.mutationOptions({
      onSuccess: () => {
        setBlockDomain("");
        invalidateAll();
      },
      onError: onErr,
    }),
  );
  const removeBlock = useMutation(
    trpc.topicAdmin.removeBlock.mutationOptions({
      onSuccess: invalidateAll,
      onError: onErr,
    }),
  );
  const addChannel = useMutation(
    trpc.topicAdmin.addChannel.mutationOptions({
      onSuccess: () => {
        setChannelId("");
        setChannelTitle("");
        invalidateAll();
      },
      onError: onErr,
    }),
  );
  const removeChannel = useMutation(
    trpc.topicAdmin.removeChannel.mutationOptions({
      onSuccess: invalidateAll,
      onError: onErr,
    }),
  );

  const budgetData = budget.data;
  const pct =
    budgetData?.limit != null && budgetData.limit > 0
      ? Math.min(100, Math.round((budgetData.ratio ?? 0) * 100))
      : budgetData?.exceeded
        ? 100
        : 0;

  return (
    <div className="mx-auto w-full max-w-6xl space-y-4 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            {t("topicAdmin.title")}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {t("topicAdmin.subtitle")}
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={invalidateAll}>
          <RefreshCw className="mr-2 h-4 w-4" />
          {t("topicAdmin.refresh")}
        </Button>
      </div>

      <Tabs defaultValue="overview">
        <TabsList className="flex h-auto flex-wrap">
          <TabsTrigger value="overview">
            {t("topicAdmin.tabs_overview")}
          </TabsTrigger>
          <TabsTrigger value="budget">
            {t("topicAdmin.tabs_budget")}
          </TabsTrigger>
          <TabsTrigger value="users">{t("topicAdmin.tabs_users")}</TabsTrigger>
          <TabsTrigger value="sources">
            {t("topicAdmin.tabs_sources")}
          </TabsTrigger>
          <TabsTrigger value="prices">
            {t("topicAdmin.tabs_prices")}
          </TabsTrigger>
          <TabsTrigger value="usage">{t("topicAdmin.tabs_usage")}</TabsTrigger>
          <TabsTrigger value="audit">{t("topicAdmin.tabs_audit")}</TabsTrigger>
          <TabsTrigger value="analytics">
            {t("topicAdmin.tabs_analytics")}
          </TabsTrigger>
        </TabsList>

        <TabsContent value="overview" className="space-y-4">
          {overview.isLoading ? <Skeleton className="h-40 w-full" /> : null}
          {overview.data ? (
            <>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {(
                  [
                    ["topics", overview.data.counts.topics],
                    ["scans", overview.data.counts.scans],
                    ["documents", overview.data.counts.documents],
                    ["users", overview.data.counts.users],
                  ] as const
                ).map(([k, v]) => (
                  <Card key={k}>
                    <CardHeader className="pb-2">
                      <CardDescription>{t(`topicAdmin.${k}`)}</CardDescription>
                      <CardHeading className="text-2xl">{v}</CardHeading>
                    </CardHeader>
                  </Card>
                ))}
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <Card>
                  <CardHeader className="pb-2">
                    <CardDescription>
                      {t("topicAdmin.month_usage")} ·{" "}
                      {overview.data.monthUsage.month}
                    </CardDescription>
                    <CardHeading className="text-2xl">
                      {formatUsd(overview.data.monthUsage.costUsd)}
                    </CardHeading>
                  </CardHeader>
                  <CardContent className="text-xs text-muted-foreground">
                    {t("topicAdmin.month_calls")}:{" "}
                    {overview.data.monthUsage.rows}
                  </CardContent>
                </Card>
                <Card>
                  <CardHeader className="pb-2">
                    <CardDescription>{t("topicAdmin.health")}</CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-2">
                    {(health.data?.checks ?? []).map((c) => (
                      <div
                        key={c.name}
                        className="flex items-start gap-2 text-sm"
                      >
                        <Badge variant={c.ok ? "default" : "destructive"}>
                          {c.ok ? t("topicAdmin.ok") : t("topicAdmin.fail")}
                        </Badge>
                        <span>
                          <span className="font-medium">{c.name}</span>:{" "}
                          {c.detail}
                        </span>
                      </div>
                    ))}
                  </CardContent>
                </Card>
              </div>
              <Card>
                <CardHeader>
                  <CardHeading className="text-base">
                    {t("topicAdmin.recent_failed")}
                  </CardHeading>
                </CardHeader>
                <CardContent>
                  {overview.data.recentFailed.length === 0 ? (
                    <p className="text-sm text-muted-foreground">
                      {t("topicAdmin.none")}
                    </p>
                  ) : (
                    <ul className="space-y-2 text-sm">
                      {overview.data.recentFailed.map((s) => (
                        <li key={s.id} className="rounded border p-2">
                          <span className="font-medium">#{s.id}</span> · topic #
                          {s.topicId} · {formatViDateTime(s.finishedAt)} ·{" "}
                          <span className="text-destructive">{s.error}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </CardContent>
              </Card>
            </>
          ) : null}
        </TabsContent>

        <TabsContent value="budget" className="space-y-4">
          <Card>
            <CardHeader>
              <CardHeading className="text-base">
                {t("topicAdmin.tabs_budget")}
              </CardHeading>
            </CardHeader>
            <CardContent className="space-y-4">
              {budgetData ? (
                <>
                  <div className="grid gap-3 sm:grid-cols-3">
                    <div>
                      <p className="text-xs text-muted-foreground">
                        {t("topicAdmin.budget_spent")}
                      </p>
                      <p className="text-xl font-semibold">
                        {formatUsd(budgetData.spent)}
                      </p>
                    </div>
                    <div>
                      <p className="text-xs text-muted-foreground">
                        {t("topicAdmin.budget_limit")}
                      </p>
                      <p className="text-xl font-semibold">
                        {budgetData.limit != null
                          ? formatUsd(Number(budgetData.limit))
                          : t("topicAdmin.budget_none")}
                      </p>
                    </div>
                    <div>
                      <p className="text-xs text-muted-foreground">
                        {t("topicAdmin.budget_level")}
                      </p>
                      <p className="text-xl font-semibold">
                        {budgetData.level}
                      </p>
                    </div>
                  </div>
                  <Progress value={pct} />
                  <p className="text-sm text-muted-foreground">
                    {t("topicAdmin.budget_percent")}: {pct}%
                  </p>
                </>
              ) : (
                <Skeleton className="h-20 w-full" />
              )}
              <div className="flex flex-wrap items-end gap-2 border-t pt-3">
                <div className="space-y-1">
                  <Label htmlFor="admin-budget">
                    {t("topicAdmin.budget_limit")}
                  </Label>
                  <Input
                    id="admin-budget"
                    type="number"
                    min="0"
                    step="0.01"
                    value={budgetInput}
                    onChange={(e) => setBudgetInput(e.target.value)}
                    placeholder={
                      budgetData?.limit != null
                        ? String(budgetData.limit)
                        : "10"
                    }
                    className="w-44"
                  />
                </div>
                <ActionButton
                  loading={setBudget.isPending}
                  disabled={
                    budgetInput.trim() === "" ||
                    Number(budgetInput) < 0 ||
                    Number.isNaN(Number(budgetInput))
                  }
                  onClick={() =>
                    setBudget.mutate({
                      monthly_budget_usd: Number(budgetInput),
                    })
                  }
                >
                  {t("topicAdmin.budget_save")}
                </ActionButton>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="users" className="space-y-4">
          <Card>
            <CardHeader>
              <CardHeading className="text-base">
                {t("topicAdmin.tabs_users")}
              </CardHeading>
            </CardHeader>
            <CardContent>
              {users.isLoading ? <Skeleton className="h-32 w-full" /> : null}
              {users.data ? (
                <TableWrap>
                  <table className="w-full text-sm">
                    <thead>
                      <tr>
                        <Head>{t("topicAdmin.user")}</Head>
                        <Head>Email</Head>
                        <Head>{t("topicAdmin.set_role")}</Head>
                      </tr>
                    </thead>
                    <tbody>
                      {users.data.map((u) => (
                        <Row key={u.id}>
                          <Cell>{u.name}</Cell>
                          <Cell>{u.email}</Cell>
                          <Cell>
                            <select
                              aria-label={t("topicAdmin.set_role")}
                              className="rounded-md border bg-background px-2 py-1 text-sm"
                              value={u.role}
                              onChange={(e) =>
                                setRole.mutate({
                                  user_id: u.id,
                                  role: e.target.value as "admin" | "member",
                                })
                              }
                            >
                              <option value="member">
                                {t("topicAdmin.role_member")}
                              </option>
                              <option value="admin">
                                {t("topicAdmin.role_admin")}
                              </option>
                            </select>
                          </Cell>
                        </Row>
                      ))}
                    </tbody>
                  </table>
                </TableWrap>
              ) : null}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="sources" className="space-y-4">
          <Card>
            <CardHeader>
              <CardHeading className="text-base">
                {t("topicAdmin.source_config")}
              </CardHeading>
              <CardDescription>
                {t("topicAdmin.source_enabled")} /{" "}
                {t("topicAdmin.source_disabled")}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {(sourceConfigs.data ?? []).map((s) => (
                <div
                  key={s.name}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3"
                >
                  <div>
                    <p className="text-sm font-medium">{s.name}</p>
                    <p className="text-xs text-muted-foreground">
                      {JSON.stringify(s.config ?? {})}
                    </p>
                  </div>
                  <label className="flex cursor-pointer items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      className="h-4 w-4 accent-primary"
                      checked={s.enabled}
                      disabled={setSourceConfig.isPending}
                      onChange={(e) =>
                        setSourceConfig.mutate({
                          name: s.name as
                            | "google_news"
                            | "searxng"
                            | "reddit"
                            | "medium"
                            | "youtube"
                            | "social"
                            | "apify",
                          enabled: e.target.checked,
                          config: (s.config ?? {}) as Record<string, unknown>,
                        })
                      }
                    />
                    {s.enabled
                      ? t("topicAdmin.source_enabled")
                      : t("topicAdmin.source_disabled")}
                  </label>
                </div>
              ))}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardHeading className="text-base">
                {t("topicAdmin.blocklist")}
              </CardHeading>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex flex-wrap gap-2">
                <Input
                  value={blockDomain}
                  onChange={(e) => setBlockDomain(e.target.value)}
                  placeholder={t("topicAdmin.block_placeholder")}
                  className="max-w-xs"
                />
                <ActionButton
                  loading={addBlock.isPending}
                  disabled={!blockDomain.trim()}
                  onClick={() =>
                    addBlock.mutate({ domain: blockDomain.trim() })
                  }
                >
                  {t("topicAdmin.add_block")}
                </ActionButton>
              </div>
              <div className="flex flex-wrap gap-2">
                {(blocklist.data ?? []).map((b) => (
                  <Badge
                    key={b.domain}
                    variant="secondary"
                    className="flex items-center gap-1 py-1"
                  >
                    {b.domain}
                    <button
                      type="button"
                      className="ml-1 underline hover:text-destructive"
                      onClick={() => removeBlock.mutate({ domain: b.domain })}
                    >
                      {t("topicAdmin.remove")}
                    </button>
                  </Badge>
                ))}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardHeading className="text-base">
                {t("topicAdmin.channels")}
              </CardHeading>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex flex-wrap gap-2">
                <Input
                  value={channelId}
                  onChange={(e) => setChannelId(e.target.value)}
                  placeholder={t("topicAdmin.channel_id")}
                  className="max-w-xs"
                />
                <Input
                  value={channelTitle}
                  onChange={(e) => setChannelTitle(e.target.value)}
                  placeholder={t("topicAdmin.channel_title")}
                  className="max-w-xs"
                />
                <ActionButton
                  loading={addChannel.isPending}
                  disabled={!channelId.trim() || !channelTitle.trim()}
                  onClick={() =>
                    addChannel.mutate({
                      channel_id: channelId.trim(),
                      title: channelTitle.trim(),
                    })
                  }
                >
                  {t("topicAdmin.add_channel")}
                </ActionButton>
              </div>
              {(channels.data ?? []).length > 0 ? (
                <TableWrap>
                  <table className="w-full text-sm">
                    <thead>
                      <tr>
                        <Head>{t("topicAdmin.channel_id")}</Head>
                        <Head>{t("topicAdmin.channel_title")}</Head>
                        <Head />
                      </tr>
                    </thead>
                    <tbody>
                      {(channels.data ?? []).map((c) => (
                        <Row key={c.channelId}>
                          <Cell>{c.channelId}</Cell>
                          <Cell>{c.title}</Cell>
                          <Cell>
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() =>
                                removeChannel.mutate({
                                  channel_id: c.channelId,
                                })
                              }
                            >
                              {t("topicAdmin.remove")}
                            </Button>
                          </Cell>
                        </Row>
                      ))}
                    </tbody>
                  </table>
                </TableWrap>
              ) : null}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="prices" className="space-y-4">
          <Card>
            <CardHeader>
              <CardHeading className="text-base">
                {t("topicAdmin.model_prices")}
              </CardHeading>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex flex-wrap items-end gap-2">
                <div className="space-y-1">
                  <Label htmlFor="mp-model">{t("topicAdmin.model")}</Label>
                  <Input
                    id="mp-model"
                    value={priceModel}
                    onChange={(e) => setPriceModel(e.target.value)}
                    className="w-56"
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="mp-in">{t("topicAdmin.input_price")}</Label>
                  <Input
                    id="mp-in"
                    type="number"
                    min="0"
                    step="0.0001"
                    value={priceIn}
                    onChange={(e) => setPriceIn(e.target.value)}
                    className="w-32"
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="mp-out">{t("topicAdmin.output_price")}</Label>
                  <Input
                    id="mp-out"
                    type="number"
                    min="0"
                    step="0.0001"
                    value={priceOut}
                    onChange={(e) => setPriceOut(e.target.value)}
                    className="w-32"
                  />
                </div>
                <ActionButton
                  loading={setModelPrice.isPending}
                  disabled={
                    !priceModel.trim() ||
                    priceIn === "" ||
                    priceOut === "" ||
                    Number(priceIn) < 0 ||
                    Number(priceOut) < 0
                  }
                  onClick={() =>
                    setModelPrice.mutate({
                      model: priceModel.trim(),
                      input_usd_per_1m: Number(priceIn),
                      output_usd_per_1m: Number(priceOut),
                    })
                  }
                >
                  {t("topicAdmin.add_price")}
                </ActionButton>
              </div>
              {(modelPrices.data ?? []).length > 0 ? (
                <TableWrap>
                  <table className="w-full text-sm">
                    <thead>
                      <tr>
                        <Head>{t("topicAdmin.model")}</Head>
                        <Head>{t("topicAdmin.input_price")}</Head>
                        <Head>{t("topicAdmin.output_price")}</Head>
                        <Head />
                      </tr>
                    </thead>
                    <tbody>
                      {(modelPrices.data ?? []).map((p) => (
                        <Row key={p.model}>
                          <Cell>{p.model}</Cell>
                          <Cell>{p.inputUsdPer1m}</Cell>
                          <Cell>{p.outputUsdPer1m}</Cell>
                          <Cell>
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() =>
                                deleteModelPrice.mutate({ model: p.model })
                              }
                            >
                              {t("topicAdmin.delete")}
                            </Button>
                          </Cell>
                        </Row>
                      ))}
                    </tbody>
                  </table>
                </TableWrap>
              ) : null}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardHeading className="text-base">
                {t("topicAdmin.source_prices")}
              </CardHeading>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex flex-wrap items-end gap-2">
                <div className="space-y-1">
                  <Label htmlFor="sp-name">{t("topicAdmin.source")}</Label>
                  <Input
                    id="sp-name"
                    value={srcName}
                    onChange={(e) => setSrcName(e.target.value)}
                    className="w-48"
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="sp-cost">{t("topicAdmin.unit_price")}</Label>
                  <Input
                    id="sp-cost"
                    type="number"
                    min="0"
                    step="0.0001"
                    value={srcCost}
                    onChange={(e) => setSrcCost(e.target.value)}
                    className="w-32"
                  />
                </div>
                <ActionButton
                  loading={setSourcePrice.isPending}
                  disabled={
                    !srcName.trim() || srcCost === "" || Number(srcCost) < 0
                  }
                  onClick={() =>
                    setSourcePrice.mutate({
                      source: srcName.trim(),
                      unit_cost_usd: Number(srcCost),
                    })
                  }
                >
                  {t("topicAdmin.add_source_price")}
                </ActionButton>
              </div>
              {(sourcePrices.data ?? []).length > 0 ? (
                <TableWrap>
                  <table className="w-full text-sm">
                    <thead>
                      <tr>
                        <Head>{t("topicAdmin.source")}</Head>
                        <Head>{t("topicAdmin.unit_price")}</Head>
                      </tr>
                    </thead>
                    <tbody>
                      {(sourcePrices.data ?? []).map((p) => (
                        <Row key={p.source}>
                          <Cell>{p.source}</Cell>
                          <Cell>{p.unitCostUsd}</Cell>
                        </Row>
                      ))}
                    </tbody>
                  </table>
                </TableWrap>
              ) : null}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="usage" className="space-y-4">
          <div className="flex flex-wrap items-end gap-2">
            <div className="space-y-1">
              <Label htmlFor="usage-month">{t("topicAdmin.usage_month")}</Label>
              <Input
                id="usage-month"
                value={month}
                onChange={(e) => setMonth(e.target.value)}
                className="w-40"
              />
            </div>
          </div>
          {usage.data ? (
            <>
              <Card>
                <CardHeader>
                  <CardHeading className="text-base">
                    {t("topicAdmin.usage_totals")} · {usage.data.month}
                  </CardHeading>
                </CardHeader>
                <CardContent>
                  <TableWrap>
                    <table className="w-full text-sm">
                      <thead>
                        <tr>
                          <Head>{t("topicAdmin.kind")}</Head>
                          <Head>{t("topicAdmin.provider")}</Head>
                          <Head>{t("topicAdmin.step")}</Head>
                          <Head>{t("topicAdmin.calls")}</Head>
                          <Head>{t("topicAdmin.tokens_in")}</Head>
                          <Head>{t("topicAdmin.tokens_out")}</Head>
                          <Head>{t("topicAdmin.cost")}</Head>
                        </tr>
                      </thead>
                      <tbody>
                        {usage.data.totals.map((r, i) => (
                          <Row key={i}>
                            <Cell>{r.kind}</Cell>
                            <Cell>{r.provider}</Cell>
                            <Cell>{r.step}</Cell>
                            <Cell>{Number(r.calls)}</Cell>
                            <Cell>{Number(r.inputTokens)}</Cell>
                            <Cell>{Number(r.outputTokens)}</Cell>
                            <Cell>{formatUsd(r.cost)}</Cell>
                          </Row>
                        ))}
                      </tbody>
                    </table>
                  </TableWrap>
                </CardContent>
              </Card>
              <Card>
                <CardHeader>
                  <CardHeading className="text-base">
                    {t("topicAdmin.usage_rows")}
                  </CardHeading>
                </CardHeader>
                <CardContent>
                  <TableWrap>
                    <table className="w-full text-sm">
                      <thead>
                        <tr>
                          <Head>{t("topicAdmin.time")}</Head>
                          <Head>{t("topicAdmin.kind")}</Head>
                          <Head>{t("topicAdmin.provider")}</Head>
                          <Head>{t("topicAdmin.model")}</Head>
                          <Head>{t("topicAdmin.step")}</Head>
                          <Head>{t("topicAdmin.tokens_in")}</Head>
                          <Head>{t("topicAdmin.tokens_out")}</Head>
                          <Head>{t("topicAdmin.cost")}</Head>
                          <Head>{t("topicAdmin.user")}</Head>
                          <Head>{t("topicAdmin.topic")}</Head>
                        </tr>
                      </thead>
                      <tbody>
                        {usage.data.rows.map((r) => (
                          <Row key={r.id}>
                            <Cell className="whitespace-nowrap">
                              {formatViDateTime(r.createdAt)}
                            </Cell>
                            <Cell>{r.kind}</Cell>
                            <Cell>{r.provider ?? ""}</Cell>
                            <Cell>{r.model ?? ""}</Cell>
                            <Cell>{r.step ?? ""}</Cell>
                            <Cell>{r.inputTokens ?? ""}</Cell>
                            <Cell>{r.outputTokens ?? ""}</Cell>
                            <Cell>{formatUsd(r.costUsd ?? 0)}</Cell>
                            <Cell className="max-w-32 truncate">
                              {r.userId ?? ""}
                            </Cell>
                            <Cell>{r.topicId ?? ""}</Cell>
                          </Row>
                        ))}
                      </tbody>
                    </table>
                  </TableWrap>
                </CardContent>
              </Card>
            </>
          ) : (
            <Skeleton className="h-40 w-full" />
          )}
        </TabsContent>

        <TabsContent value="audit" className="space-y-4">
          <Card>
            <CardHeader>
              <CardHeading className="text-base">
                {t("topicAdmin.tabs_audit")}
              </CardHeading>
            </CardHeader>
            <CardContent>
              {(auditLogs.data ?? []).length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  {t("topicAdmin.audit_empty")}
                </p>
              ) : (
                <TableWrap>
                  <table className="w-full text-sm">
                    <thead>
                      <tr>
                        <Head>{t("topicAdmin.time")}</Head>
                        <Head>{t("topicAdmin.audit_action")}</Head>
                        <Head>{t("topicAdmin.audit_resource")}</Head>
                        <Head>{t("topicAdmin.audit_actor")}</Head>
                        <Head>{t("topicAdmin.audit_meta")}</Head>
                      </tr>
                    </thead>
                    <tbody>
                      {(auditLogs.data ?? []).map((a) => (
                        <Row key={a.id}>
                          <Cell className="whitespace-nowrap">
                            {formatViDateTime(a.createdAt)}
                          </Cell>
                          <Cell>{a.action}</Cell>
                          <Cell>
                            {a.resourceType} {a.resourceId ?? ""}
                          </Cell>
                          <Cell className="max-w-32 truncate">
                            {a.actorUserId ?? ""}
                          </Cell>
                          <Cell className="max-w-64 break-all text-xs">
                            {JSON.stringify(a.metadata ?? {})}
                          </Cell>
                        </Row>
                      ))}
                    </tbody>
                  </table>
                </TableWrap>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="analytics" className="space-y-4">
          <Card>
            <CardHeader>
              <CardHeading className="text-base">
                {t("topicAdmin.tabs_analytics")}
              </CardHeading>
              <CardDescription>
                {t("topicAdmin.analytics_note")}
              </CardDescription>
            </CardHeader>
            <CardContent>
              {(analytics.data ?? []).length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  {t("topicAdmin.analytics_empty")}
                </p>
              ) : (
                <TableWrap>
                  <table className="w-full text-sm">
                    <thead>
                      <tr>
                        <Head>{t("topicAdmin.analytics_event")}</Head>
                        <Head>{t("topicAdmin.analytics_count")}</Head>
                      </tr>
                    </thead>
                    <tbody>
                      {(analytics.data ?? []).map((r) => (
                        <Row key={r.event}>
                          <Cell>{r.event}</Cell>
                          <Cell>{r.count}</Cell>
                        </Row>
                      ))}
                    </tbody>
                  </table>
                </TableWrap>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
      {overview.isError ? (
        <Alert variant="destructive">
          <AlertDescription>{overview.error.message}</AlertDescription>
        </Alert>
      ) : null}
    </div>
  );
}
