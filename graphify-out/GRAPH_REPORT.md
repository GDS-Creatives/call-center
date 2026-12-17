# Graph Report - call-center  (2026-12-17)

## Corpus Check
- 776 files · ~1,349,531 words
- Verdict: corpus is large enough that graph structure adds value.

## Summary
- 2187 nodes · 2456 edges · 67 communities detected
- Extraction: 79% EXTRACTED · 21% INFERRED · 0% AMBIGUOUS · INFERRED: 507 edges (avg confidence: 0.8)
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
- [[_COMMUNITY_Community 26|Community 26]]
- [[_COMMUNITY_Community 27|Community 27]]
- [[_COMMUNITY_Community 28|Community 28]]
- [[_COMMUNITY_Community 30|Community 30]]
- [[_COMMUNITY_Community 31|Community 31]]
- [[_COMMUNITY_Community 32|Community 32]]
- [[_COMMUNITY_Community 33|Community 33]]
- [[_COMMUNITY_Community 34|Community 34]]
- [[_COMMUNITY_Community 36|Community 36]]
- [[_COMMUNITY_Community 37|Community 37]]
- [[_COMMUNITY_Community 38|Community 38]]
- [[_COMMUNITY_Community 39|Community 39]]
- [[_COMMUNITY_Community 40|Community 40]]
- [[_COMMUNITY_Community 45|Community 45]]
- [[_COMMUNITY_Community 47|Community 47]]
- [[_COMMUNITY_Community 49|Community 49]]
- [[_COMMUNITY_Community 50|Community 50]]
- [[_COMMUNITY_Community 52|Community 52]]
- [[_COMMUNITY_Community 55|Community 55]]
- [[_COMMUNITY_Community 56|Community 56]]
- [[_COMMUNITY_Community 57|Community 57]]
- [[_COMMUNITY_Community 58|Community 58]]
- [[_COMMUNITY_Community 59|Community 59]]
- [[_COMMUNITY_Community 60|Community 60]]
- [[_COMMUNITY_Community 63|Community 63]]
- [[_COMMUNITY_Community 64|Community 64]]
- [[_COMMUNITY_Community 65|Community 65]]
- [[_COMMUNITY_Community 66|Community 66]]
- [[_COMMUNITY_Community 68|Community 68]]
- [[_COMMUNITY_Community 80|Community 80]]
- [[_COMMUNITY_Community 82|Community 82]]
- [[_COMMUNITY_Community 91|Community 91]]
- [[_COMMUNITY_Community 94|Community 94]]
- [[_COMMUNITY_Community 95|Community 95]]
- [[_COMMUNITY_Community 99|Community 99]]
- [[_COMMUNITY_Community 100|Community 100]]
- [[_COMMUNITY_Community 102|Community 102]]
- [[_COMMUNITY_Community 105|Community 105]]
- [[_COMMUNITY_Community 114|Community 114]]
- [[_COMMUNITY_Community 115|Community 115]]
- [[_COMMUNITY_Community 116|Community 116]]
- [[_COMMUNITY_Community 244|Community 244]]

## God Nodes (most connected - your core abstractions)
1. `showToast()` - 119 edges
2. `query()` - 84 edges
3. `queryOne()` - 45 edges
4. `emailLayout()` - 20 edges
5. `refresh()` - 16 edges
6. `transaction()` - 16 edges
7. `refresh()` - 14 edges
8. `AgentRepository` - 13 edges
9. `submitAdjustment()` - 12 edges
10. `getTelephonyProvider()` - 12 edges

## Surprising Connections (you probably didn't know these)
- `copyLink()` --calls--> `showToast()`  [INFERRED]
  src\app\(public)\blog\[slug]\page.tsx → src\lib\use-toast.ts
- `toggleActive()` --calls--> `showToast()`  [INFERRED]
  src\app\dashboard\admin\plans\page.tsx → src\lib\use-toast.ts
- `deletePlan()` --calls--> `showToast()`  [INFERRED]
  src\app\dashboard\admin\plans\page.tsx → src\lib\use-toast.ts
- `handleApplySavedView()` --calls--> `showToast()`  [INFERRED]
  src\app\dashboard\calls\page.tsx → src\lib\use-toast.ts
- `simulateCall()` --calls--> `showToast()`  [INFERRED]
  src\app\dashboard\calls\page.tsx → src\lib\use-toast.ts

## Communities

### Community 0 - "Community 0"
Cohesion: 0.01
Nodes (50): AffiliateRepository, AgencyRepository, AgentFeeRepository, AgentSubscriptionRepository, BidOverrideRepository, BlogPostRepository, CallEventRepository, listNotes() (+42 more)

### Community 1 - "Community 1"
Cohesion: 0.02
Nodes (105): handleCreate(), handleDelete(), handleContactAdmin(), handleJoin(), consentRequestBody(), handleTopUp(), refresh(), toggleConsent() (+97 more)

### Community 2 - "Community 2"
Cohesion: 0.03
Nodes (51): assertTransition(), canTransition(), isTerminal(), selectAgent(), decodeClientState(), publishCallEvent(), main(), getRealDid() (+43 more)

### Community 3 - "Community 3"
Cohesion: 0.05
Nodes (42): datePresetForFilters(), dateRangeForPreset(), formatDateInput(), applyDatePreset(), function(), handleApplySavedView(), handleDeleteSavedView(), handleExport() (+34 more)

### Community 4 - "Community 4"
Cohesion: 0.04
Nodes (22): toExportRow(), driveFileId(), drivePreviewUrl(), formatCents(), signedAmount(), appendFilters(), buildLedgerExportUrl(), buildLedgerListUrl() (+14 more)

### Community 5 - "Community 5"
Cohesion: 0.06
Nodes (40): billingModeToFlag(), parseAmountToCents(), adjustmentSignature(), applyImport(), buildCreditImportBody(), classifyBulkImportResult(), createImportErrorState(), createImportSuccessState() (+32 more)

### Community 6 - "Community 6"
Cohesion: 0.1
Nodes (44): getTransport(), sendEmail(), smtpConfigured(), agencyInviteEmail(), agentApprovedEmail(), agentWelcomeEmail(), appBaseUrl(), ctaButton() (+36 more)

### Community 7 - "Community 7"
Cohesion: 0.06
Nodes (33): CallRepository, sqlFor(), main(), main(), decryptSecret(), encryptSecret(), key(), getStripe() (+25 more)

### Community 8 - "Community 8"
Cohesion: 0.06
Nodes (28): hashPhone(), normalizeE164(), GET(), POST(), sql(), effectiveBalanceSql(), WalletEntryRepository, canGoOnline() (+20 more)

### Community 9 - "Community 9"
Cohesion: 0.05
Nodes (18): generateMetadata(), DashboardPage(), requireCallAccess(), scopeFor(), apiHandler(), clearAuthCache(), fail(), publicApiHandler() (+10 more)

### Community 10 - "Community 10"
Cohesion: 0.09
Nodes (23): GET(), isLoginRequest(), POST(), readLoginOutcome(), unavailable(), appendAccessLog(), clientIp(), clientIpCandidates() (+15 more)

### Community 11 - "Community 11"
Cohesion: 0.1
Nodes (23): assignRowKeys(), canonicalField(), fileBatchId(), findColumn(), fingerprintRows(), parseCreditCsv(), parseCsvRecords(), rotr() (+15 more)

### Community 12 - "Community 12"
Cohesion: 0.09
Nodes (24): uploadRequest(), req(), replaceForCampaign(), transaction(), syncOfferWalletPauses(), creditTopupPayment(), findOrCreateTopupPayment(), parseCents() (+16 more)

### Community 13 - "Community 13"
Cohesion: 0.14
Nodes (21): handleSubmit(), handleSubmit(), resetCaptcha(), clearPendingSignupEmail(), clearPendingSignupPreferences(), emailsMatch(), ensureAgentProfile(), ensureAgentProfileForUser() (+13 more)

### Community 14 - "Community 14"
Cohesion: 0.1
Nodes (13): listOf(), loadAgencyOptions(), loadAgentOptions(), appendFilters(), buildFeesExportUrl(), buildFeesListUrl(), loadDirectories(), appendFilters() (+5 more)

### Community 15 - "Community 15"
Cohesion: 0.13
Nodes (19): bind(), buildFeesWhere(), buildFinanceWhere(), buildInvoicesWhere(), buildLedgerWhere(), buildPaymentsWhere(), exportFinanceRows(), FinanceQueryError (+11 more)

### Community 16 - "Community 16"
Cohesion: 0.12
Nodes (17): configured(), hashPhone(), request(), requireEnv(), RetreaverError, handleRetreaverWebhook(), linkPair(), linkRetreaverCalls() (+9 more)

### Community 17 - "Community 17"
Cohesion: 0.17
Nodes (20): check(), contractIssueFor(), independentC7ChargeContractIssue(), independentChargeContractIssue(), independentOldEraContractIssue(), independentRegime(), independentSubscriptionEraContractIssue(), main() (+12 more)

### Community 18 - "Community 18"
Cohesion: 0.11
Nodes (9): beat(), count(), deviceVerified(), goOffline(), NotificationBadge(), onPageHide(), onWake(), toggleAvailability() (+1 more)

### Community 19 - "Community 19"
Cohesion: 0.17
Nodes (3): presenceFreshSql(), presenceStaleSql(), AgentRepository

### Community 20 - "Community 20"
Cohesion: 0.13
Nodes (2): CampaignRepository, q()

### Community 21 - "Community 21"
Cohesion: 0.15
Nodes (6): addNote(), addTag(), fetchData(), removeTag(), updateStatus(), SupportTicketRepository

### Community 22 - "Community 22"
Cohesion: 0.14
Nodes (7): copyText(), copyTrackingLink(), handleRefresh(), fetchData(), handleRecharge(), handleTransfer(), refreshLedger()

### Community 23 - "Community 23"
Cohesion: 0.13
Nodes (7): AppError, AuthError, ConflictError, ForbiddenError, NotFoundError, RateLimitError, ValidationError

### Community 24 - "Community 24"
Cohesion: 0.16
Nodes (4): canContinueStep1(), handleContinue(), handleCreateVertical(), handleSubmit()

### Community 26 - "Community 26"
Cohesion: 0.17
Nodes (2): LeadRepository, leadStatusForOutcome()

### Community 27 - "Community 27"
Cohesion: 0.35
Nodes (9): ensureRedis(), findAvailablePort(), killAll(), main(), removeEnvLocal(), resolveDbHost(), startGateway(), startOnPort() (+1 more)

### Community 28 - "Community 28"
Cohesion: 0.25
Nodes (7): appendConsentEvent(), findCurrentConsent(), evaluateFeeConsentPolicy(), feeConsentPolicyState(), FeeConsentUnavailableError, recordFeeConsent(), resolveCurrentFeeConsent()

### Community 30 - "Community 30"
Cohesion: 0.27
Nodes (5): durationMinutes(), formatDate(), formatDuration(), formatTime(), parseLocalDate()

### Community 31 - "Community 31"
Cohesion: 0.22
Nodes (2): getClient(), requireEnv()

### Community 32 - "Community 32"
Cohesion: 0.24
Nodes (3): isAnswerablePhase(), mapSdkPhase(), SdkCallTracker

### Community 33 - "Community 33"
Cohesion: 0.33
Nodes (5): focusPaymentsTab(), moveTab(), nextPaymentsTab(), paymentsTabUrl(), selectTab()

### Community 34 - "Community 34"
Cohesion: 0.36
Nodes (7): getAppBaseUrl(), campaignCid(), deployCampaign(), getCampaignRetreaverNumbers(), retreaverConfigured(), retreaverWebhookUrl(), syncRetreaverCampaigns()

### Community 36 - "Community 36"
Cohesion: 0.36
Nodes (5): buildSetupSteps(), formatSetupCurrency(), isSetupStatusData(), isStringArray(), readSetupResponse()

### Community 37 - "Community 37"
Cohesion: 0.38
Nodes (3): enumerate(), onChange(), startMic()

### Community 38 - "Community 38"
Cohesion: 0.33
Nodes (3): callerDisplay(), doPoll(), formatPhone()

### Community 39 - "Community 39"
Cohesion: 0.38
Nodes (4): isDismissKey(), nextFocusIndex(), focusableElements(), handleKeyDown()

### Community 40 - "Community 40"
Cohesion: 0.52
Nodes (6): create(), findById(), findMany(), fullTable(), softDelete(), update()

### Community 45 - "Community 45"
Cohesion: 0.53
Nodes (4): getYoutubeId(), isYoutubeUrl(), tutorialArtwork(), youtubeThumb()

### Community 47 - "Community 47"
Cohesion: 0.4
Nodes (1): copyLink()

### Community 49 - "Community 49"
Cohesion: 0.5
Nodes (2): csvCell(), isFormulaText()

### Community 50 - "Community 50"
Cohesion: 0.7
Nodes (4): extractToc(), inline(), renderMarkdown(), slugifyHeading()

### Community 52 - "Community 52"
Cohesion: 0.4
Nodes (1): InvoiceRepository

### Community 55 - "Community 55"
Cohesion: 0.6
Nodes (3): c7Row(), row(), subscriptionEraRow()

### Community 56 - "Community 56"
Cohesion: 0.67
Nodes (2): scanDocument(), selfTest()

### Community 57 - "Community 57"
Cohesion: 0.5
Nodes (3): Rebuild the graphify code graph, forcing the overwrite.  WHY THIS EXISTS -------, Always overwrite graph.json (the node-count guard is bypassed)., to_json_force()

### Community 58 - "Community 58"
Cohesion: 0.83
Nodes (3): apiGet(), main(), signIn()

### Community 59 - "Community 59"
Cohesion: 0.67
Nodes (2): getDid(), main()

### Community 60 - "Community 60"
Cohesion: 0.83
Nodes (3): check(), main(), section()

### Community 63 - "Community 63"
Cohesion: 0.5
Nodes (2): CanAccess(), usePermission()

### Community 64 - "Community 64"
Cohesion: 0.5
Nodes (1): AgentPlanRepository

### Community 65 - "Community 65"
Cohesion: 0.5
Nodes (1): DispositionPayoutRepository

### Community 66 - "Community 66"
Cohesion: 0.67
Nodes (2): liveCampaigns(), staleUnfundedAgent()

### Community 68 - "Community 68"
Cohesion: 0.5
Nodes (1): RetreaverError

### Community 80 - "Community 80"
Cohesion: 1.0
Nodes (2): GET(), pendingMigrations()

### Community 82 - "Community 82"
Cohesion: 0.67
Nodes (1): isAdmin()

### Community 91 - "Community 91"
Cohesion: 1.0
Nodes (2): handleTimeUpdate(), sendProgress()

### Community 94 - "Community 94"
Cohesion: 1.0
Nodes (2): Sparkline(), useReducedMotion()

### Community 95 - "Community 95"
Cohesion: 1.0
Nodes (2): xAt(), yAt()

### Community 99 - "Community 99"
Cohesion: 1.0
Nodes (2): assertSpendableBalance(), walletBalance()

### Community 100 - "Community 100"
Cohesion: 0.67
Nodes (1): SmsSendError

### Community 102 - "Community 102"
Cohesion: 1.0
Nodes (2): findBetterAuthMigration(), seed()

### Community 105 - "Community 105"
Cohesion: 0.67
Nodes (1): FeatureRequestRepository

### Community 114 - "Community 114"
Cohesion: 1.0
Nodes (2): ensurePlatformMembership(), membershipAgency()

### Community 115 - "Community 115"
Cohesion: 0.67
Nodes (1): RetreaverError

### Community 116 - "Community 116"
Cohesion: 1.0
Nodes (2): checkTelnyxConnection(), telnyxPresence()

### Community 244 - "Community 244"
Cohesion: 1.0
Nodes (1): LeadNoteRepository

## Knowledge Gaps
- **3 isolated node(s):** `Rebuild the graphify code graph, forcing the overwrite.  WHY THIS EXISTS -------`, `Always overwrite graph.json (the node-count guard is bypassed).`, `LeadNoteRepository`
  These have ≤1 connection - possible missing edges or undocumented components.
- **Thin community `Community 20`** (17 nodes): `CampaignRepository`, `.create()`, `.findById()`, `.findByPublisher()`, `.findByRetreaverCid()`, `.findMany()`, `.findManyWithBid()`, `.findRetreaverLinked()`, `.getPublisherIds()`, `.linkRetreaverCid()`, `.setPublisherIds()`, `live-role-play.js`, `ok()`, `q()`, `q1()`, `section()`, `campaigns.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 26`** (12 nodes): `LeadRepository`, `.assign()`, `.create()`, `.createFromCall()`, `.findById()`, `.findMany()`, `.findManyWithFilters()`, `.getDistinctSources()`, `isQualifiedOutcome()`, `leadStatusForOutcome()`, `constants.ts`, `leads.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 31`** (10 nodes): `getClient()`, `getEventId()`, `getFromField()`, `getOccurredAt()`, `getToField()`, `keyToPem()`, `requireEnv()`, `resolveCallControlId()`, `resolveEventType()`, `telnyx.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 47`** (5 nodes): `copyLink()`, `formatDate()`, `onScroll()`, `scrollToSection()`, `page.tsx`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 49`** (5 nodes): `csvCell()`, `escapeCsv()`, `isFormulaText()`, `toCsv()`, `csv.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 52`** (5 nodes): `InvoiceRepository`, `.create()`, `.findById()`, `.findMany()`, `invoices.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 56`** (4 nodes): `exists()`, `audit-docs.mjs`, `scanDocument()`, `selfTest()`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 59`** (4 nodes): `getDid()`, `main()`, `snapshot()`, `live-monitor.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 63`** (4 nodes): `CanAccess()`, `usePermission()`, `can-access.tsx`, `use-permission.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 64`** (4 nodes): `AgentPlanRepository`, `.findActive()`, `.findByAgency()`, `agent-plans.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 65`** (4 nodes): `DispositionPayoutRepository`, `.findByAgency()`, `.upsert()`, `disposition-payouts.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 66`** (4 nodes): `fundedAgent()`, `liveCampaigns()`, `staleUnfundedAgent()`, `agent-funding.test.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 68`** (4 nodes): `call()`, `RetreaverError`, `.constructor()`, `phase5.test.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 80`** (3 nodes): `GET()`, `pendingMigrations()`, `route.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 82`** (3 nodes): `isAdmin()`, `route.ts`, `route.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 91`** (3 nodes): `page.tsx`, `handleTimeUpdate()`, `sendProgress()`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 94`** (3 nodes): `Sparkline()`, `useReducedMotion()`, `sparkline.tsx`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 95`** (3 nodes): `xAt()`, `yAt()`, `Analytics.tsx`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 99`** (3 nodes): `assertSpendableBalance()`, `walletBalance()`, `ledger.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 100`** (3 nodes): `SmsSendError`, `.constructor()`, `sms.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 102`** (3 nodes): `findBetterAuthMigration()`, `seed()`, `seed.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 105`** (3 nodes): `FeatureRequestRepository`, `.incrementVotes()`, `feature-requests.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 114`** (3 nodes): `ensurePlatformMembership()`, `membershipAgency()`, `platform-agency.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 115`** (3 nodes): `RetreaverError`, `.constructor()`, `retreaver-campaigns.test.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 116`** (3 nodes): `checkTelnyxConnection()`, `telnyxPresence()`, `telnyx.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 244`** (2 nodes): `LeadNoteRepository`, `lead-notes.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `showToast()` connect `Community 1` to `Community 3`, `Community 4`, `Community 5`, `Community 38`, `Community 13`, `Community 47`, `Community 18`, `Community 21`, `Community 22`, `Community 24`?**
  _High betweenness centrality (0.162) - this node is a cross-community bridge._
- **Why does `query()` connect `Community 0` to `Community 2`, `Community 6`, `Community 7`, `Community 8`, `Community 9`, `Community 11`, `Community 12`, `Community 15`, `Community 19`, `Community 20`, `Community 21`?**
  _High betweenness centrality (0.104) - this node is a cross-community bridge._
- **Why does `updateStatus()` connect `Community 21` to `Community 1`?**
  _High betweenness centrality (0.101) - this node is a cross-community bridge._
- **Are the 118 inferred relationships involving `showToast()` (e.g. with `handleSubmit()` and `handleSubmit()`) actually correct?**
  _`showToast()` has 118 INFERRED edges - model-reasoned connections that need verification._
- **Are the 82 inferred relationships involving `query()` (e.g. with `main()` and `main()`) actually correct?**
  _`query()` has 82 INFERRED edges - model-reasoned connections that need verification._
- **Are the 44 inferred relationships involving `queryOne()` (e.g. with `main()` and `.findByAgentId()`) actually correct?**
  _`queryOne()` has 44 INFERRED edges - model-reasoned connections that need verification._
- **Are the 15 inferred relationships involving `refresh()` (e.g. with `save()` and `remove()`) actually correct?**
  _`refresh()` has 15 INFERRED edges - model-reasoned connections that need verification._