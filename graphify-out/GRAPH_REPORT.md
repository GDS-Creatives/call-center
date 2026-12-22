# Graph Report - call-center  (2026-12-23)

## Corpus Check
- 950 files · ~1,564,725 words
- Verdict: corpus is large enough that graph structure adds value.

## Summary
- 2898 nodes · 3653 edges · 79 communities detected
- Extraction: 77% EXTRACTED · 23% INFERRED · 0% AMBIGUOUS · INFERRED: 836 edges (avg confidence: 0.8)
- Token cost: 0 input · 0 output

## Community Hubs (Navigation)
- [[_COMMUNITY_Community 0|Community 0]]
- [[_COMMUNITY_Community 1|Community 1]]
- [[_COMMUNITY_Community 2|Community 2]]
- [[_COMMUNITY_Community 3|Community 3]]
- [[_COMMUNITY_Community 4|Community 4]]
- [[_COMMUNITY_Community 5|Community 5]]
- [[_COMMUNITY_Community 6|Community 6]]
- [[_COMMUNITY_Community 7|Community 7]]
- [[_COMMUNITY_Community 8|Community 8]]
- [[_COMMUNITY_Community 9|Community 9]]
- [[_COMMUNITY_Community 10|Community 10]]
- [[_COMMUNITY_Community 11|Community 11]]
- [[_COMMUNITY_Community 12|Community 12]]
- [[_COMMUNITY_Community 13|Community 13]]
- [[_COMMUNITY_Community 14|Community 14]]
- [[_COMMUNITY_Community 15|Community 15]]
- [[_COMMUNITY_Community 16|Community 16]]
- [[_COMMUNITY_Community 17|Community 17]]
- [[_COMMUNITY_Community 18|Community 18]]
- [[_COMMUNITY_Community 19|Community 19]]
- [[_COMMUNITY_Community 20|Community 20]]
- [[_COMMUNITY_Community 21|Community 21]]
- [[_COMMUNITY_Community 22|Community 22]]
- [[_COMMUNITY_Community 23|Community 23]]
- [[_COMMUNITY_Community 24|Community 24]]
- [[_COMMUNITY_Community 25|Community 25]]
- [[_COMMUNITY_Community 26|Community 26]]
- [[_COMMUNITY_Community 27|Community 27]]
- [[_COMMUNITY_Community 28|Community 28]]
- [[_COMMUNITY_Community 29|Community 29]]
- [[_COMMUNITY_Community 31|Community 31]]
- [[_COMMUNITY_Community 32|Community 32]]
- [[_COMMUNITY_Community 34|Community 34]]
- [[_COMMUNITY_Community 35|Community 35]]
- [[_COMMUNITY_Community 36|Community 36]]
- [[_COMMUNITY_Community 37|Community 37]]
- [[_COMMUNITY_Community 38|Community 38]]
- [[_COMMUNITY_Community 39|Community 39]]
- [[_COMMUNITY_Community 41|Community 41]]
- [[_COMMUNITY_Community 42|Community 42]]
- [[_COMMUNITY_Community 43|Community 43]]
- [[_COMMUNITY_Community 44|Community 44]]
- [[_COMMUNITY_Community 49|Community 49]]
- [[_COMMUNITY_Community 50|Community 50]]
- [[_COMMUNITY_Community 52|Community 52]]
- [[_COMMUNITY_Community 53|Community 53]]
- [[_COMMUNITY_Community 55|Community 55]]
- [[_COMMUNITY_Community 57|Community 57]]
- [[_COMMUNITY_Community 60|Community 60]]
- [[_COMMUNITY_Community 61|Community 61]]
- [[_COMMUNITY_Community 62|Community 62]]
- [[_COMMUNITY_Community 63|Community 63]]
- [[_COMMUNITY_Community 64|Community 64]]
- [[_COMMUNITY_Community 65|Community 65]]
- [[_COMMUNITY_Community 68|Community 68]]
- [[_COMMUNITY_Community 71|Community 71]]
- [[_COMMUNITY_Community 73|Community 73]]
- [[_COMMUNITY_Community 75|Community 75]]
- [[_COMMUNITY_Community 76|Community 76]]
- [[_COMMUNITY_Community 77|Community 77]]
- [[_COMMUNITY_Community 80|Community 80]]
- [[_COMMUNITY_Community 83|Community 83]]
- [[_COMMUNITY_Community 93|Community 93]]
- [[_COMMUNITY_Community 98|Community 98]]
- [[_COMMUNITY_Community 100|Community 100]]
- [[_COMMUNITY_Community 107|Community 107]]
- [[_COMMUNITY_Community 117|Community 117]]
- [[_COMMUNITY_Community 121|Community 121]]
- [[_COMMUNITY_Community 122|Community 122]]
- [[_COMMUNITY_Community 127|Community 127]]
- [[_COMMUNITY_Community 128|Community 128]]
- [[_COMMUNITY_Community 129|Community 129]]
- [[_COMMUNITY_Community 132|Community 132]]
- [[_COMMUNITY_Community 133|Community 133]]
- [[_COMMUNITY_Community 136|Community 136]]
- [[_COMMUNITY_Community 144|Community 144]]
- [[_COMMUNITY_Community 145|Community 145]]
- [[_COMMUNITY_Community 146|Community 146]]
- [[_COMMUNITY_Community 303|Community 303]]

## God Nodes (most connected - your core abstractions)
1. `showToast()` - 126 edges
2. `query()` - 100 edges
3. `query()` - 89 edges
4. `queryOne()` - 58 edges
5. `main()` - 36 edges
6. `getReport()` - 21 edges
7. `emailLayout()` - 20 edges
8. `recordWebhookDelivery()` - 19 edges
9. `transaction()` - 18 edges
10. `refresh()` - 17 edges

## Surprising Connections (you probably didn't know these)
- `main()` --calls--> `currentDatabaseTime()`  [INFERRED]
  scripts\verify-agent-360.ts → src\server\db.ts
- `signedCents()` --calls--> `formatCents()`  [INFERRED]
  src\app\dashboard\admin\payments\ledger-panel.tsx → src\lib\format.ts
- `toggleActive()` --calls--> `showToast()`  [INFERRED]
  src\app\dashboard\admin\plans\page.tsx → src\lib\use-toast.ts
- `deletePlan()` --calls--> `showToast()`  [INFERRED]
  src\app\dashboard\admin\plans\page.tsx → src\lib\use-toast.ts
- `handleApplySavedView()` --calls--> `showToast()`  [INFERRED]
  src\app\dashboard\calls\page.tsx → src\lib\use-toast.ts

## Communities

### Community 0 - "Community 0"
Cohesion: 0.01
Nodes (67): generateMetadata(), AffiliateRepository, AgencyRepository, AgentFeeRepository, AgentSubscriptionRepository, BidOverrideRepository, BlogPostRepository, CallEventRepository (+59 more)

### Community 1 - "Community 1"
Cohesion: 0.01
Nodes (124): handleCreate(), handleDelete(), handleContactAdmin(), handleJoin(), consentRequestBody(), handleTopUp(), refresh(), toggleConsent() (+116 more)

### Community 2 - "Community 2"
Cohesion: 0.03
Nodes (56): assertTransition(), canTransition(), isTerminal(), readsForbiddenFlag(), walk(), selectAgent(), decodeClientState(), publishCallEvent() (+48 more)

### Community 3 - "Community 3"
Cohesion: 0.05
Nodes (74): compareTimeThenId(), evaluateAccessRisk(), evaluateAuthenticationBurst(), evaluateImpossibleTravel(), evaluateNewIp(), evaluateRepeatedWebhookFailure(), evaluateSharedDevice(), haversineDistanceKm() (+66 more)

### Community 4 - "Community 4"
Cohesion: 0.03
Nodes (43): toExportRow(), formatMoney(), driveFileId(), drivePreviewUrl(), formatCents(), formatDuration(), signedAmount(), appendFilters() (+35 more)

### Community 5 - "Community 5"
Cohesion: 0.04
Nodes (63): billingModeToFlag(), assignRowKeys(), canonicalField(), fileBatchId(), findColumn(), fingerprintRows(), parseAmountToCents(), parseCreditCsv() (+55 more)

### Community 6 - "Community 6"
Cohesion: 0.04
Nodes (56): parseForRedaction(), POST(), signedRequest(), boundedString(), canApplyIdentityVerificationEvent(), cleanEnv(), diditEnvConfig(), identityReadForStatus() (+48 more)

### Community 7 - "Community 7"
Cohesion: 0.05
Nodes (42): datePresetForFilters(), dateRangeForPreset(), formatDateInput(), applyDatePreset(), function(), handleApplySavedView(), handleDeleteSavedView(), handleExport() (+34 more)

### Community 8 - "Community 8"
Cohesion: 0.08
Nodes (52): getTransport(), sendEmail(), smtpConfigured(), agencyInviteEmail(), agentApprovedEmail(), agentWelcomeEmail(), appBaseUrl(), ctaButton() (+44 more)

### Community 9 - "Community 9"
Cohesion: 0.06
Nodes (36): buildCallsListSql(), CallRepository, sqlFor(), main(), main(), check(), main(), decryptSecret() (+28 more)

### Community 10 - "Community 10"
Cohesion: 0.07
Nodes (41): bind(), buildFeesWhere(), buildFinanceExportRows(), buildFinanceReadQuery(), buildFinanceWhere(), buildInvoicesWhere(), buildLedgerWhere(), buildPaymentsWhere() (+33 more)

### Community 11 - "Community 11"
Cohesion: 0.06
Nodes (36): GET(), isLoginRequest(), POST(), readLoginOutcome(), unavailable(), appendAccessLog(), check(), main() (+28 more)

### Community 12 - "Community 12"
Cohesion: 0.1
Nodes (41): csvCell(), isFormulaText(), toCsv(), toExcelBuffer(), buildReportExportResponse(), applyReportFilters(), callScopeClauses(), emptySummary() (+33 more)

### Community 13 - "Community 13"
Cohesion: 0.06
Nodes (23): focusLogsTab(), loadDirectories(), logsTabUrl(), moveTab(), nextLogsTab(), selectTab(), listOf(), loadAgencyOptions() (+15 more)

### Community 14 - "Community 14"
Cohesion: 0.07
Nodes (30): uploadRequest(), req(), transaction(), chargeAgentFee(), safeAuditIp(), writeFeeChargeAudit(), decideIdentityVerification(), IdentityComplianceError (+22 more)

### Community 15 - "Community 15"
Cohesion: 0.1
Nodes (32): hashPhone(), normalizeE164(), evaluatePingGuarded(), GET(), POST(), queryFields(), check(), main() (+24 more)

### Community 16 - "Community 16"
Cohesion: 0.06
Nodes (20): AdminCompliancePage(), DashboardPage(), AgentDetailPage(), renderPage(), requireCallAccess(), scopeFor(), AdminLogsPage(), okNoStore() (+12 more)

### Community 17 - "Community 17"
Cohesion: 0.11
Nodes (22): feeAgentWalletDebitEnabled(), feeAutochargeConfig(), feeAutochargeSweepEnabled(), parseFeeAutochargeFlag(), positiveIntegerOrDefault(), createGateReporter(), evaluateGatePreconditions(), formatPreconditionRefusal() (+14 more)

### Community 18 - "Community 18"
Cohesion: 0.14
Nodes (21): handleSubmit(), handleSubmit(), resetCaptcha(), clearPendingSignupEmail(), clearPendingSignupPreferences(), emailsMatch(), ensureAgentProfile(), ensureAgentProfileForUser() (+13 more)

### Community 19 - "Community 19"
Cohesion: 0.18
Nodes (24): buildAnnouncementFromRecord(), buildClosedSaleAnnouncement(), firstNameOnly(), formatClosedSaleAnnouncement(), isCarrier(), isPolicyType(), policyArticle(), sortLeaderboard() (+16 more)

### Community 20 - "Community 20"
Cohesion: 0.12
Nodes (17): configured(), hashPhone(), request(), requireEnv(), RetreaverError, handleRetreaverWebhook(), linkPair(), linkRetreaverCalls() (+9 more)

### Community 21 - "Community 21"
Cohesion: 0.17
Nodes (23): addUtcMonths(), buildLogStorageStatus(), classifyLogPartitions(), createLogPartitionSql(), dropLogPartitionSql(), emitLogStorageAlert(), evaluateLogStorageBudget(), formatBytes() (+15 more)

### Community 22 - "Community 22"
Cohesion: 0.11
Nodes (8): moveTab(), selectTab(), agent360TabUrl(), appendAgent360Filters(), buildAgent360ExportUrl(), buildAgent360ListUrl(), focusAgent360Tab(), nextAgent360Tab()

### Community 23 - "Community 23"
Cohesion: 0.17
Nodes (20): check(), contractIssueFor(), independentC7ChargeContractIssue(), independentChargeContractIssue(), independentOldEraContractIssue(), independentRegime(), independentSubscriptionEraContractIssue(), main() (+12 more)

### Community 24 - "Community 24"
Cohesion: 0.17
Nodes (3): presenceFreshSql(), presenceStaleSql(), AgentRepository

### Community 25 - "Community 25"
Cohesion: 0.15
Nodes (7): beat(), count(), goOffline(), NotificationBadge(), onPageHide(), onWake(), useSocket()

### Community 26 - "Community 26"
Cohesion: 0.13
Nodes (7): AppError, AuthError, ConflictError, ForbiddenError, NotFoundError, RateLimitError, ValidationError

### Community 27 - "Community 27"
Cohesion: 0.16
Nodes (4): canContinueStep1(), handleContinue(), handleCreateVertical(), handleSubmit()

### Community 28 - "Community 28"
Cohesion: 0.17
Nodes (4): request(), exportRequest(), SystemSettingRepository, request()

### Community 29 - "Community 29"
Cohesion: 0.17
Nodes (3): feeConsentReasonCopy(), riskSignalStateLabel(), riskSignalBadgeClass()

### Community 31 - "Community 31"
Cohesion: 0.17
Nodes (2): LeadRepository, leadStatusForOutcome()

### Community 32 - "Community 32"
Cohesion: 0.35
Nodes (9): ensureRedis(), findAvailablePort(), killAll(), main(), removeEnvLocal(), resolveDbHost(), startGateway(), startOnPort() (+1 more)

### Community 34 - "Community 34"
Cohesion: 0.27
Nodes (5): durationMinutes(), formatDate(), formatDuration(), formatTime(), parseLocalDate()

### Community 35 - "Community 35"
Cohesion: 0.22
Nodes (2): getClient(), requireEnv()

### Community 36 - "Community 36"
Cohesion: 0.24
Nodes (3): isAnswerablePhase(), mapSdkPhase(), SdkCallTracker

### Community 37 - "Community 37"
Cohesion: 0.25
Nodes (3): handleSubmit(), validateContactField(), validateContactForm()

### Community 38 - "Community 38"
Cohesion: 0.33
Nodes (5): focusPaymentsTab(), moveTab(), nextPaymentsTab(), paymentsTabUrl(), selectTab()

### Community 39 - "Community 39"
Cohesion: 0.36
Nodes (7): getAppBaseUrl(), campaignCid(), deployCampaign(), getCampaignRetreaverNumbers(), retreaverConfigured(), retreaverWebhookUrl(), syncRetreaverCampaigns()

### Community 41 - "Community 41"
Cohesion: 0.38
Nodes (3): enumerate(), onChange(), startMic()

### Community 42 - "Community 42"
Cohesion: 0.38
Nodes (4): isDismissKey(), nextFocusIndex(), focusableElements(), handleKeyDown()

### Community 43 - "Community 43"
Cohesion: 0.48
Nodes (5): delivery(), failure(), iso(), located(), success()

### Community 44 - "Community 44"
Cohesion: 0.52
Nodes (6): create(), findById(), findMany(), fullTable(), softDelete(), update()

### Community 49 - "Community 49"
Cohesion: 0.53
Nodes (4): getYoutubeId(), isYoutubeUrl(), tutorialArtwork(), youtubeThumb()

### Community 50 - "Community 50"
Cohesion: 0.4
Nodes (2): buildBlogFeed(), BlogArchivePage()

### Community 52 - "Community 52"
Cohesion: 0.8
Nodes (4): isNavItemActive(), navItemMatches(), resolveActiveNavHref(), stripHrefQuery()

### Community 53 - "Community 53"
Cohesion: 0.5
Nodes (3): buildPrivacyPolicyContent(), normalizedPolicyVersion(), PrivacyPolicyVersionRequiredError

### Community 55 - "Community 55"
Cohesion: 0.7
Nodes (4): extractToc(), inline(), renderMarkdown(), slugifyHeading()

### Community 57 - "Community 57"
Cohesion: 0.4
Nodes (1): InvoiceRepository

### Community 60 - "Community 60"
Cohesion: 0.6
Nodes (3): c7Row(), row(), subscriptionEraRow()

### Community 61 - "Community 61"
Cohesion: 0.67
Nodes (2): scanDocument(), selfTest()

### Community 62 - "Community 62"
Cohesion: 0.5
Nodes (3): Rebuild the graphify code graph, forcing the overwrite.  WHY THIS EXISTS -------, Always overwrite graph.json (the node-count guard is bypassed)., to_json_force()

### Community 63 - "Community 63"
Cohesion: 0.83
Nodes (3): apiGet(), main(), signIn()

### Community 64 - "Community 64"
Cohesion: 0.67
Nodes (2): getDid(), main()

### Community 65 - "Community 65"
Cohesion: 0.83
Nodes (3): check(), main(), section()

### Community 68 - "Community 68"
Cohesion: 0.83
Nodes (3): appendLogFilters(), buildLogsExportUrl(), buildLogsListUrl()

### Community 71 - "Community 71"
Cohesion: 0.67
Nodes (2): describeIdentityState(), stateCopy()

### Community 73 - "Community 73"
Cohesion: 0.67
Nodes (2): statusTone(), statusVariant()

### Community 75 - "Community 75"
Cohesion: 0.5
Nodes (2): CanAccess(), usePermission()

### Community 76 - "Community 76"
Cohesion: 0.5
Nodes (1): AgentPlanRepository

### Community 77 - "Community 77"
Cohesion: 0.5
Nodes (1): DispositionPayoutRepository

### Community 80 - "Community 80"
Cohesion: 0.67
Nodes (2): liveCampaigns(), staleUnfundedAgent()

### Community 83 - "Community 83"
Cohesion: 0.5
Nodes (1): RetreaverError

### Community 93 - "Community 93"
Cohesion: 1.0
Nodes (2): failureResponse(), statusForOutcome()

### Community 98 - "Community 98"
Cohesion: 1.0
Nodes (2): GET(), pendingMigrations()

### Community 100 - "Community 100"
Cohesion: 0.67
Nodes (1): isAdmin()

### Community 107 - "Community 107"
Cohesion: 1.0
Nodes (2): flattenNavGroups(), navHrefs()

### Community 117 - "Community 117"
Cohesion: 1.0
Nodes (2): handleTimeUpdate(), sendProgress()

### Community 121 - "Community 121"
Cohesion: 1.0
Nodes (2): Sparkline(), useReducedMotion()

### Community 122 - "Community 122"
Cohesion: 1.0
Nodes (2): xAt(), yAt()

### Community 127 - "Community 127"
Cohesion: 1.0
Nodes (2): assertSpendableBalance(), walletBalance()

### Community 128 - "Community 128"
Cohesion: 1.0
Nodes (2): isReportTab(), parseReportTab()

### Community 129 - "Community 129"
Cohesion: 0.67
Nodes (1): SmsSendError

### Community 132 - "Community 132"
Cohesion: 1.0
Nodes (2): findBetterAuthMigration(), seed()

### Community 133 - "Community 133"
Cohesion: 0.67
Nodes (1): Pool

### Community 136 - "Community 136"
Cohesion: 0.67
Nodes (1): FeatureRequestRepository

### Community 144 - "Community 144"
Cohesion: 1.0
Nodes (2): ensurePlatformMembership(), membershipAgency()

### Community 145 - "Community 145"
Cohesion: 0.67
Nodes (1): RetreaverError

### Community 146 - "Community 146"
Cohesion: 1.0
Nodes (2): checkTelnyxConnection(), telnyxPresence()

### Community 303 - "Community 303"
Cohesion: 1.0
Nodes (1): LeadNoteRepository

## Knowledge Gaps
- **4 isolated node(s):** `Rebuild the graphify code graph, forcing the overwrite.  WHY THIS EXISTS -------`, `Always overwrite graph.json (the node-count guard is bypassed).`, `Pool`, `LeadNoteRepository`
  These have ≤1 connection - possible missing edges or undocumented components.
- **Thin community `Community 31`** (12 nodes): `LeadRepository`, `.assign()`, `.create()`, `.createFromCall()`, `.findById()`, `.findMany()`, `.findManyWithFilters()`, `.getDistinctSources()`, `isQualifiedOutcome()`, `leadStatusForOutcome()`, `constants.ts`, `leads.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 35`** (10 nodes): `getClient()`, `getEventId()`, `getFromField()`, `getOccurredAt()`, `getToField()`, `keyToPem()`, `requireEnv()`, `resolveCallControlId()`, `resolveEventType()`, `telnyx.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 50`** (5 nodes): `buildBlogFeed()`, `projectBlogPost()`, `BlogArchivePage()`, `blog-feed.ts`, `page.tsx`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 57`** (5 nodes): `InvoiceRepository`, `.create()`, `.findById()`, `.findMany()`, `invoices.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 61`** (4 nodes): `exists()`, `audit-docs.mjs`, `scanDocument()`, `selfTest()`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 64`** (4 nodes): `getDid()`, `main()`, `snapshot()`, `live-monitor.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 71`** (4 nodes): `describeIdentityState()`, `identityBadgeClass()`, `stateCopy()`, `identity-view.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 73`** (4 nodes): `badge.tsx`, `Badge()`, `statusTone()`, `statusVariant()`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 75`** (4 nodes): `CanAccess()`, `usePermission()`, `can-access.tsx`, `use-permission.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 76`** (4 nodes): `AgentPlanRepository`, `.findActive()`, `.findByAgency()`, `agent-plans.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 77`** (4 nodes): `DispositionPayoutRepository`, `.findByAgency()`, `.upsert()`, `disposition-payouts.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 80`** (4 nodes): `fundedAgent()`, `liveCampaigns()`, `staleUnfundedAgent()`, `agent-funding.test.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 83`** (4 nodes): `call()`, `RetreaverError`, `.constructor()`, `phase5.test.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 93`** (3 nodes): `failureResponse()`, `statusForOutcome()`, `route.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 98`** (3 nodes): `GET()`, `pendingMigrations()`, `route.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 100`** (3 nodes): `isAdmin()`, `route.ts`, `route.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 107`** (3 nodes): `flattenNavGroups()`, `navHrefs()`, `nav-config.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 117`** (3 nodes): `page.tsx`, `handleTimeUpdate()`, `sendProgress()`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 121`** (3 nodes): `Sparkline()`, `useReducedMotion()`, `sparkline.tsx`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 122`** (3 nodes): `xAt()`, `yAt()`, `Analytics.tsx`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 127`** (3 nodes): `assertSpendableBalance()`, `walletBalance()`, `ledger.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 128`** (3 nodes): `isReportTab()`, `parseReportTab()`, `reports.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 129`** (3 nodes): `SmsSendError`, `.constructor()`, `sms.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 132`** (3 nodes): `findBetterAuthMigration()`, `seed()`, `seed.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 133`** (3 nodes): `makeClient()`, `Pool`, `db.test.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 136`** (3 nodes): `FeatureRequestRepository`, `.incrementVotes()`, `feature-requests.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 144`** (3 nodes): `ensurePlatformMembership()`, `membershipAgency()`, `platform-agency.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 145`** (3 nodes): `RetreaverError`, `.constructor()`, `retreaver-campaigns.test.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 146`** (3 nodes): `checkTelnyxConnection()`, `telnyxPresence()`, `telnyx.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 303`** (2 nodes): `LeadNoteRepository`, `lead-notes.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `showToast()` connect `Community 1` to `Community 4`, `Community 5`, `Community 7`, `Community 18`, `Community 27`?**
  _High betweenness centrality (0.164) - this node is a cross-community bridge._
- **Why does `queryOne()` connect `Community 0` to `Community 1`, `Community 3`, `Community 6`, `Community 8`, `Community 9`, `Community 12`, `Community 19`, `Community 24`?**
  _High betweenness centrality (0.092) - this node is a cross-community bridge._
- **Why does `transaction()` connect `Community 14` to `Community 0`, `Community 8`, `Community 2`, `Community 5`?**
  _High betweenness centrality (0.091) - this node is a cross-community bridge._
- **Are the 125 inferred relationships involving `showToast()` (e.g. with `handleSubmit()` and `handleSubmit()`) actually correct?**
  _`showToast()` has 125 INFERRED edges - model-reasoned connections that need verification._
- **Are the 99 inferred relationships involving `query()` (e.g. with `main()` and `main()`) actually correct?**
  _`query()` has 99 INFERRED edges - model-reasoned connections that need verification._
- **Are the 86 inferred relationships involving `query()` (e.g. with `main()` and `main()`) actually correct?**
  _`query()` has 86 INFERRED edges - model-reasoned connections that need verification._
- **Are the 57 inferred relationships involving `queryOne()` (e.g. with `main()` and `.findByAgentId()`) actually correct?**
  _`queryOne()` has 57 INFERRED edges - model-reasoned connections that need verification._