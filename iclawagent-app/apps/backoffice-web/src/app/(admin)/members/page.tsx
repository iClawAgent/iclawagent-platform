"use client";

import { useEffect, useState, useCallback } from "react";
import Link from "next/link";
import { Search, ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Select } from "@/components/ui/select";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useAdmin } from "@/hooks/use-admin";
import { api } from "@/lib/api";
import { DEMO_MODE } from "@/lib/demo/config";
import { formatDate, planLabel, statusBadgeVariant } from "@/lib/utils";
import type {
  BackofficeMemberListResponse,
  MemberPlan,
  MemberStatus,
} from "@iclawagent/shared";

const PAGE_SIZE = 20;

export default function MembersPage() {
  const { admin, loading: adminLoading } = useAdmin();
  const [data, setData] = useState<BackofficeMemberListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [emailFilter, setEmailFilter] = useState("");
  const [planFilter, setPlanFilter] = useState<MemberPlan | "">("");
  const [statusFilter, setStatusFilter] = useState<MemberStatus | "">("");

  const fetchMembers = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.members.list({
        email: emailFilter || undefined,
        plan: (planFilter as MemberPlan) || undefined,
        status: (statusFilter as MemberStatus) || undefined,
        page,
        limit: PAGE_SIZE,
      });
      setData(res);
    } catch (err) {
      console.error("Failed to load members:", err);
    } finally {
      setLoading(false);
    }
  }, [emailFilter, planFilter, statusFilter, page]);

  useEffect(() => {
    if (admin) fetchMembers();
  }, [admin, fetchMembers]);

  function handleSearch() {
    setPage(1);
    fetchMembers();
  }

  if (adminLoading) {
    return (
      <div className="flex items-center justify-center py-20">
        <div className="text-muted-foreground">Loading...</div>
      </div>
    );
  }

  const totalPages = data ? Math.ceil(data.total / PAGE_SIZE) : 0;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">Members</h1>
        <p className="text-muted-foreground">
          Search and manage platform members.
        </p>
      </div>

      {/* Filters */}
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Filters</CardTitle>
          <CardDescription>
            {DEMO_MODE
              ? "Search by email or status"
              : "Search by email, plan, or status"}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <div className="flex-1">
              <Input
                placeholder="Search by email..."
                value={emailFilter}
                onChange={(e) => setEmailFilter(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && handleSearch()}
              />
            </div>
            {!DEMO_MODE && (
              <Select
                value={planFilter}
                onChange={(e) => {
                  setPlanFilter(e.target.value as MemberPlan | "");
                  setPage(1);
                }}
                className="w-full sm:w-36"
              >
                <option value="">All Plans</option>
                <option value="free_trial">Free</option>
                <option value="plus">Plus</option>
                <option value="pro">Pro</option>
              </Select>
            )}
            <Select
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value as MemberStatus | "");
                setPage(1);
              }}
              className="w-full sm:w-36"
            >
              <option value="">All Status</option>
              <option value="active">Active</option>
              <option value="disabled">Disabled</option>
            </Select>
            <Button onClick={handleSearch} className="gap-2">
              <Search className="h-4 w-4" />
              Search
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Table */}
      <Card>
        <CardContent className="p-0">
          {loading ? (
            <div className="flex items-center justify-center py-12">
              <div className="text-muted-foreground">Loading members...</div>
            </div>
          ) : (
            <>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Email</TableHead>
                    <TableHead>Name</TableHead>
                    {!DEMO_MODE && <TableHead>Plan</TableHead>}
                    <TableHead>Status</TableHead>
                    <TableHead>Bot Type</TableHead>
                    <TableHead>Joined</TableHead>
                    <TableHead />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data?.members.length === 0 ? (
                    <TableRow>
                      <TableCell
                        colSpan={DEMO_MODE ? 6 : 7}
                        className="py-8 text-center text-muted-foreground"
                      >
                        No members found.
                      </TableCell>
                    </TableRow>
                  ) : (
                    data?.members.map((m) => (
                      <TableRow key={m.id}>
                        <TableCell className="font-medium">
                          {m.email}
                        </TableCell>
                        <TableCell>{m.displayName ?? "—"}</TableCell>
                        {!DEMO_MODE && (
                          <TableCell>
                            <Badge variant="outline">{planLabel(m.plan)}</Badge>
                          </TableCell>
                        )}
                        <TableCell>
                          <Badge variant={statusBadgeVariant(m.status)}>
                            {m.status}
                          </Badge>
                        </TableCell>
                        <TableCell className="capitalize">
                          {m.telegramBotType}
                        </TableCell>
                        <TableCell className="text-muted-foreground">
                          {formatDate(m.createdAt)}
                        </TableCell>
                        <TableCell>
                          <Button variant="ghost" size="sm" asChild>
                            <Link href={`/members/${m.id}`}>View</Link>
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>

              {/* Pagination */}
              {totalPages > 1 && (
                <div className="flex items-center justify-between border-t px-4 py-3">
                  <p className="text-sm text-muted-foreground">
                    {data?.total ?? 0} members total
                  </p>
                  <div className="flex items-center gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={page <= 1}
                      onClick={() => setPage((p) => p - 1)}
                    >
                      <ChevronLeft className="h-4 w-4" />
                    </Button>
                    <span className="text-sm">
                      {page} / {totalPages}
                    </span>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={page >= totalPages}
                      onClick={() => setPage((p) => p + 1)}
                    >
                      <ChevronRight className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              )}
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
