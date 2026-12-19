# Graph Report - call-center  (2026-12-19)

## Corpus Check
- 853 files · ~1,471,068 words
- Verdict: corpus is large enough that graph structure adds value.

## Summary
- 2493 nodes · 2911 edges · 72 communities detected
- Extraction: 79% EXTRACTED · 21% INFERRED · 0% AMBIGUOUS · INFERRED: 623 edges (avg confidence: 0.8)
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
- [[_COMMUNITY_Community 27|Community 27]]
- [[_COMMUNITY_Community 28|Community 28]]
- [[_COMMUNITY_Community 29|Community 29]]
- [[_COMMUNITY_Community 31|Community 31]]
- [[_COMMUNITY_Community 32|Community 32]]
- [[_COMMUNITY_Community 33|Community 33]]
- [[_COMMUNITY_Community 34|Community 34]]
- [[_COMMUNITY_Community 35|Community 35]]
- [[_COMMUNITY_Community 37|Community 37]]
- [[_COMMUNITY_Community 38|Community 38]]
- [[_COMMUNITY_Community 39|Community 39]]
- [[_COMMUNITY_Community 40|Community 40]]
- [[_COMMUNITY_Community 44|Community 44]]
- [[_COMMUNITY_Community 47|Community 47]]
- [[_COMMUNITY_Community 48|Community 48]]
- [[_COMMUNITY_Community 50|Community 50]]
- [[_COMMUNITY_Community 51|Community 51]]
- [[_COMMUNITY_Community 53|Community 53]]
- [[_COMMUNITY_Community 54|Community 54]]
- [[_COMMUNITY_Community 57|Community 57]]
- [[_COMMUNITY_Community 58|Community 58]]
- [[_COMMUNITY_Community 59|Community 59]]
- [[_COMMUNITY_Community 60|Community 60]]
- [[_COMMUNITY_Community 61|Community 61]]
- [[_COMMUNITY_Community 62|Community 62]]
- [[_COMMUNITY_Community 64|Community 64]]
- [[_COMMUNITY_Community 67|Community 67]]
- [[_COMMUNITY_Community 70|Community 70]]
- [[_COMMUNITY_Community 71|Community 71]]
- [[_COMMUNITY_Community 72|Community 72]]
- [[_COMMUNITY_Community 74|Community 74]]
- [[_COMMUNITY_Community 76|Community 76]]
- [[_COMMUNITY_Community 86|Community 86]]
- [[_COMMUNITY_Community 91|Community 91]]
- [[_COMMUNITY_Community 93|Community 93]]
- [[_COMMUNITY_Community 105|Community 105]]
- [[_COMMUNITY_Community 108|Community 108]]
- [[_COMMUNITY_Community 109|Community 109]]
- [[_COMMUNITY_Community 113|Community 113]]
- [[_COMMUNITY_Community 114|Community 114]]
- [[_COMMUNITY_Community 116|Community 116]]
- [[_COMMUNITY_Community 119|Community 119]]
- [[_COMMUNITY_Community 127|Community 127]]
- [[_COMMUNITY_Community 128|Community 128]]
- [[_COMMUNITY_Community 129|Community 129]]
- [[_COMMUNITY_Community 271|Community 271]]

## God Nodes (most connected - your core abstractions)
1. `showToast()` - 121 edges
2. `query()` - 88 edges
3. `queryOne()` - 55 edges
4. `emailLayout()` - 20 edges
5. `recordWebhookDelivery()` - 19 edges
6. `transaction()` - 18 edges
7. `refresh()` - 17 edges
8. `refresh()` - 14 edges
9. `WalletEntryRepository` - 14 edges
10. `POST()` - 13 edges

## Surprising Connections (you probably didn't know these)
- `signedCents()` --calls--> `formatCents()`  [INFERRED]
  src\app\dashboard\admin\payments\ledger-panel.tsx → src\lib\format.ts
- `toggleActive()` --calls--> `showToast()`  [INFERRED]
  src\app\dashboard\admin\plans\page.tsx → src\lib\use-toast.ts
- `deletePlan()` --calls--> `showToast()`  [INFERRED]
  src\app\dashboard\admin\plans\page.tsx → src\lib\use-toast.ts
- `copyText()` --calls--> `showToast()`  [INFERRED]
  src\app\dashboard\publisher\page.tsx → src\lib\use-toast.ts
- `copyTrackingLink()` --calls--> `showToast()`  [INFERRED]
  src\app\dashboard\publisher\page.tsx → src\lib\use-toast.ts

## Communities

### Community 0 - "Community 0"
Cohesion: 0.01
Nodes (58): AffiliateRepository, AgencyRepository, AgentFeeRepository, AgentSubscriptionRepository, BidOverrideRepository, BlogPostRepository, CallEventRepository, listNotes() (+50 more)

### Community 1 - "Community 1"
Cohesion: 0.01
Nodes (127): handleCreate(), handleDelete(), handleContactAdmin(), handleJoin(), consentRequestBody(), handleTopUp(), refresh(), toggleConsent() (+119 more)

### Community 2 - "Community 2"
Cohesion: 0.03
Nodes (54): assertTransition(), canTransition(), isTerminal(), readsForbiddenFlag(), walk(), selectAgent(), decodeClientState(), publishCallEvent() (+46 more)

### Community 3 - "Community 3"
Cohesion: 0.04
Nodes (59): buildCallsListSql(), CallRepository, sqlFor(), buildWebhookEventWhere(), main(), check(), main(), bind() (+51 more)

### Community 4 - "Community 4"
Cohesion: 0.04
Nodes (59): parseForRedaction(), POST(), signedRequest(), boundedString(), canApplyIdentityVerificationEvent(), cleanEnv(), diditEnvConfig(), identityReadForStatus() (+51 more)

### Community 5 - "Community 5"
Cohesion: 0.08
Nodes (52): getTransport(), sendEmail(), smtpConfigured(), agencyInviteEmail(), agentApprovedEmail(), agentWelcomeEmail(), appBaseUrl(), ctaButton() (+44 more)

### Community 6 - "Community 6"
Cohesion: 0.04
Nodes (33): generateMetadata(), AdminCompliancePage(), DashboardPage(), requireCallAccess(), scopeFor(), AdminLogsPage(), apiHandler(), clearAuthCache() (+25 more)

### Community 7 - "Community 7"
Cohesion: 0.06
Nodes (38): GET(), isLoginRequest(), POST(), readLoginOutcome(), unavailable(), appendAccessLog(), buildAccessLogCountQuery(), buildAccessLogReadQuery() (+30 more)

### Community 8 - "Community 8"
Cohesion: 0.06
Nodes (40): billingModeToFlag(), parseAmountToCents(), adjustmentSignature(), applyImport(), buildCreditImportBody(), classifyBulkImportResult(), createImportErrorState(), createImportSuccessState() (+32 more)

### Community 9 - "Community 9"
Cohesion: 0.05
Nodes (18): toExportRow(), driveFileId(), drivePreviewUrl(), formatCents(), signedAmount(), appendFilters(), buildPaymentsExportUrl(), buildPaymentsListUrl() (+10 more)

### Community 10 - "Community 10"
Cohesion: 0.08
Nodes (30): uploadRequest(), req(), main(), decryptSecret(), encryptSecret(), key(), getStripe(), getStripeMode() (+22 more)

### Community 11 - "Community 11"
Cohesion: 0.09
Nodes (33): hashPhone(), normalizeE164(), evaluatePingGuarded(), GET(), POST(), queryFields(), sql(), check() (+25 more)

### Community 12 - "Community 12"
Cohesion: 0.08
Nodes (20): focusLogsTab(), loadDirectories(), logsTabUrl(), moveTab(), nextLogsTab(), selectTab(), listOf(), loadAgencyOptions() (+12 more)

### Community 13 - "Community 13"
Cohesion: 0.1
Nodes (23): assignRowKeys(), canonicalField(), fileBatchId(), findColumn(), fingerprintRows(), parseCreditCsv(), parseCsvRecords(), rotr() (+15 more)

### Community 14 - "Community 14"
Cohesion: 0.11
Nodes (22): feeAgentWalletDebitEnabled(), feeAutochargeConfig(), feeAutochargeSweepEnabled(), parseFeeAutochargeFlag(), positiveIntegerOrDefault(), createGateReporter(), evaluateGatePreconditions(), formatPreconditionRefusal() (+14 more)

### Community 15 - "Community 15"
Cohesion: 0.14
Nodes (21): handleSubmit(), handleSubmit(), resetCaptcha(), clearPendingSignupEmail(), clearPendingSignupPreferences(), emailsMatch(), ensureAgentProfile(), ensureAgentProfileForUser() (+13 more)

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
Cohesion: 0.2
Nodes (18): buildQuery(), cleanParam(), managedForTab(), managedQueryFor(), parseBooleanParam(), parseBufferParam(), parseCallFilters(), parseDateParam() (+10 more)

### Community 20 - "Community 20"
Cohesion: 0.17
Nodes (3): presenceFreshSql(), presenceStaleSql(), AgentRepository

### Community 21 - "Community 21"
Cohesion: 0.13
Nodes (2): CampaignRepository, q()

### Community 22 - "Community 22"
Cohesion: 0.14
Nodes (7): copyText(), copyTrackingLink(), handleRefresh(), fetchData(), handleRecharge(), handleTransfer(), refreshLedger()

### Community 23 - "Community 23"
Cohesion: 0.18
Nodes (9): useCallback(), createShared(), emit(), emitAll(), getOrCreate(), teardown(), useTelnyxWebRTC(), wlog() (+1 more)

### Community 24 - "Community 24"
Cohesion: 0.13
Nodes (7): AppError, AuthError, ConflictError, ForbiddenError, NotFoundError, RateLimitError, ValidationError

### Community 25 - "Community 25"
Cohesion: 0.16
Nodes (4): canContinueStep1(), handleContinue(), handleCreateVertical(), handleSubmit()

### Community 27 - "Community 27"
Cohesion: 0.17
Nodes (2): LeadRepository, leadStatusForOutcome()

### Community 28 - "Community 28"
Cohesion: 0.35
Nodes (9): ensureRedis(), findAvailablePort(), killAll(), main(), removeEnvLocal(), resolveDbHost(), startGateway(), startOnPort() (+1 more)

### Community 29 - "Community 29"
Cohesion: 0.25
Nodes (7): appendConsentEvent(), findCurrentConsent(), evaluateFeeConsentPolicy(), feeConsentPolicyState(), FeeConsentUnavailableError, recordFeeConsent(), resolveCurrentFeeConsent()

### Community 31 - "Community 31"
Cohesion: 0.27
Nodes (5): durationMinutes(), formatDate(), formatDuration(), formatTime(), parseLocalDate()

### Community 32 - "Community 32"
Cohesion: 0.22
Nodes (2): getClient(), requireEnv()

### Community 33 - "Community 33"
Cohesion: 0.24
Nodes (3): isAnswerablePhase(), mapSdkPhase(), SdkCallTracker

### Community 34 - "Community 34"
Cohesion: 0.33
Nodes (5): focusPaymentsTab(), moveTab(), nextPaymentsTab(), paymentsTabUrl(), selectTab()

### Community 35 - "Community 35"
Cohesion: 0.36
Nodes (7): getAppBaseUrl(), campaignCid(), deployCampaign(), getCampaignRetreaverNumbers(), retreaverConfigured(), retreaverWebhookUrl(), syncRetreaverCampaigns()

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

### Community 44 - "Community 44"
Cohesion: 0.47
Nodes (4): datePresetForFilters(), dateRangeForPreset(), formatDateInput(), applyDatePreset()

### Community 47 - "Community 47"
Cohesion: 0.53
Nodes (4): getYoutubeId(), isYoutubeUrl(), tutorialArtwork(), youtubeThumb()

### Community 48 - "Community 48"
Cohesion: 0.5
Nodes (3): buildPrivacyPolicyContent(), normalizedPolicyVersion(), PrivacyPolicyVersionRequiredError

### Community 50 - "Community 50"
Cohesion: 0.5
Nodes (2): csvCell(), isFormulaText()

### Community 51 - "Community 51"
Cohesion: 0.7
Nodes (4): extractToc(), inline(), renderMarkdown(), slugifyHeading()

### Community 53 - "Community 53"
Cohesion: 0.4
Nodes (1): InvoiceRepository

### Community 54 - "Community 54"
Cohesion: 0.5
Nodes (1): SystemSettingRepository

### Community 57 - "Community 57"
Cohesion: 0.6
Nodes (3): c7Row(), row(), subscriptionEraRow()

### Community 58 - "Community 58"
Cohesion: 0.67
Nodes (2): scanDocument(), selfTest()

### Community 59 - "Community 59"
Cohesion: 0.5
Nodes (3): Rebuild the graphify code graph, forcing the overwrite.  WHY THIS EXISTS -------, Always overwrite graph.json (the node-count guard is bypassed)., to_json_force()

### Community 60 - "Community 60"
Cohesion: 0.83
Nodes (3): apiGet(), main(), signIn()

### Community 61 - "Community 61"
Cohesion: 0.67
Nodes (2): getDid(), main()

### Community 62 - "Community 62"
Cohesion: 0.83
Nodes (3): check(), main(), section()

### Community 64 - "Community 64"
Cohesion: 0.83
Nodes (3): appendLogFilters(), buildLogsExportUrl(), buildLogsListUrl()

### Community 67 - "Community 67"
Cohesion: 0.67
Nodes (2): describeIdentityState(), stateCopy()

### Community 70 - "Community 70"
Cohesion: 0.5
Nodes (2): CanAccess(), usePermission()

### Community 71 - "Community 71"
Cohesion: 0.5
Nodes (1): AgentPlanRepository

### Community 72 - "Community 72"
Cohesion: 0.5
Nodes (1): DispositionPayoutRepository

### Community 74 - "Community 74"
Cohesion: 0.67
Nodes (2): liveCampaigns(), staleUnfundedAgent()

### Community 76 - "Community 76"
Cohesion: 0.5
Nodes (1): RetreaverError

### Community 86 - "Community 86"
Cohesion: 1.0
Nodes (2): failureResponse(), statusForOutcome()

### Community 91 - "Community 91"
Cohesion: 1.0
Nodes (2): GET(), pendingMigrations()

### Community 93 - "Community 93"
Cohesion: 0.67
Nodes (1): isAdmin()

### Community 105 - "Community 105"
Cohesion: 1.0
Nodes (2): handleTimeUpdate(), sendProgress()

### Community 108 - "Community 108"
Cohesion: 1.0
Nodes (2): Sparkline(), useReducedMotion()

### Community 109 - "Community 109"
Cohesion: 1.0
Nodes (2): xAt(), yAt()

### Community 113 - "Community 113"
Cohesion: 1.0
Nodes (2): assertSpendableBalance(), walletBalance()

### Community 114 - "Community 114"
Cohesion: 0.67
Nodes (1): SmsSendError

### Community 116 - "Community 116"
Cohesion: 1.0
Nodes (2): findBetterAuthMigration(), seed()

### Community 119 - "Community 119"
Cohesion: 0.67
Nodes (1): FeatureRequestRepository

### Community 127 - "Community 127"
Cohesion: 1.0
Nodes (2): ensurePlatformMembership(), membershipAgency()

### Community 128 - "Community 128"
Cohesion: 0.67
Nodes (1): RetreaverError

### Community 129 - "Community 129"
Cohesion: 1.0
Nodes (2): checkTelnyxConnection(), telnyxPresence()

### Community 271 - "Community 271"
Cohesion: 1.0
Nodes (1): LeadNoteRepository

## Knowledge Gaps
- **3 isolated node(s):** `Rebuild the graphify code graph, forcing the overwrite.  WHY THIS EXISTS -------`, `Always overwrite graph.json (the node-count guard is bypassed).`, `LeadNoteRepository`
  These have ≤1 connection - possible missing edges or undocumented components.
- **Thin community `Community 21`** (17 nodes): `CampaignRepository`, `.create()`, `.findById()`, `.findByPublisher()`, `.findByRetreaverCid()`, `.findMany()`, `.findManyWithBid()`, `.findRetreaverLinked()`, `.getPublisherIds()`, `.linkRetreaverCid()`, `.setPublisherIds()`, `live-role-play.js`, `ok()`, `q()`, `q1()`, `section()`, `campaigns.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 27`** (12 nodes): `LeadRepository`, `.assign()`, `.create()`, `.createFromCall()`, `.findById()`, `.findMany()`, `.findManyWithFilters()`, `.getDistinctSources()`, `isQualifiedOutcome()`, `leadStatusForOutcome()`, `constants.ts`, `leads.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 32`** (10 nodes): `getClient()`, `getEventId()`, `getFromField()`, `getOccurredAt()`, `getToField()`, `keyToPem()`, `requireEnv()`, `resolveCallControlId()`, `resolveEventType()`, `telnyx.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 50`** (5 nodes): `csvCell()`, `escapeCsv()`, `isFormulaText()`, `toCsv()`, `csv.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 53`** (5 nodes): `InvoiceRepository`, `.create()`, `.findById()`, `.findMany()`, `invoices.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 54`** (5 nodes): `SystemSettingRepository`, `.get()`, `.getBoolean()`, `.set()`, `system-settings.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 58`** (4 nodes): `exists()`, `audit-docs.mjs`, `scanDocument()`, `selfTest()`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 61`** (4 nodes): `getDid()`, `main()`, `snapshot()`, `live-monitor.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 67`** (4 nodes): `describeIdentityState()`, `identityBadgeClass()`, `stateCopy()`, `identity-view.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 70`** (4 nodes): `CanAccess()`, `usePermission()`, `can-access.tsx`, `use-permission.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 71`** (4 nodes): `AgentPlanRepository`, `.findActive()`, `.findByAgency()`, `agent-plans.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 72`** (4 nodes): `DispositionPayoutRepository`, `.findByAgency()`, `.upsert()`, `disposition-payouts.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 74`** (4 nodes): `fundedAgent()`, `liveCampaigns()`, `staleUnfundedAgent()`, `agent-funding.test.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 76`** (4 nodes): `call()`, `RetreaverError`, `.constructor()`, `phase5.test.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 86`** (3 nodes): `failureResponse()`, `statusForOutcome()`, `route.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 91`** (3 nodes): `GET()`, `pendingMigrations()`, `route.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 93`** (3 nodes): `isAdmin()`, `route.ts`, `route.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 105`** (3 nodes): `page.tsx`, `handleTimeUpdate()`, `sendProgress()`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 108`** (3 nodes): `Sparkline()`, `useReducedMotion()`, `sparkline.tsx`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 109`** (3 nodes): `xAt()`, `yAt()`, `Analytics.tsx`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 113`** (3 nodes): `assertSpendableBalance()`, `walletBalance()`, `ledger.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 114`** (3 nodes): `SmsSendError`, `.constructor()`, `sms.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 116`** (3 nodes): `findBetterAuthMigration()`, `seed()`, `seed.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 119`** (3 nodes): `FeatureRequestRepository`, `.incrementVotes()`, `feature-requests.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 127`** (3 nodes): `ensurePlatformMembership()`, `membershipAgency()`, `platform-agency.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 128`** (3 nodes): `RetreaverError`, `.constructor()`, `retreaver-campaigns.test.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 129`** (3 nodes): `checkTelnyxConnection()`, `telnyxPresence()`, `telnyx.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 271`** (2 nodes): `LeadNoteRepository`, `lead-notes.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `showToast()` connect `Community 1` to `Community 38`, `Community 8`, `Community 9`, `Community 15`, `Community 18`, `Community 22`, `Community 23`, `Community 25`?**
  _High betweenness centrality (0.214) - this node is a cross-community bridge._
- **Why does `updateStatus()` connect `Community 1` to `Community 0`?**
  _High betweenness centrality (0.143) - this node is a cross-community bridge._
- **Why does `transaction()` connect `Community 0` to `Community 2`, `Community 4`, `Community 5`, `Community 6`, `Community 10`, `Community 13`?**
  _High betweenness centrality (0.111) - this node is a cross-community bridge._
- **Are the 120 inferred relationships involving `showToast()` (e.g. with `handleSubmit()` and `handleSubmit()`) actually correct?**
  _`showToast()` has 120 INFERRED edges - model-reasoned connections that need verification._
- **Are the 86 inferred relationships involving `query()` (e.g. with `main()` and `main()`) actually correct?**
  _`query()` has 86 INFERRED edges - model-reasoned connections that need verification._
- **Are the 54 inferred relationships involving `queryOne()` (e.g. with `main()` and `.findByAgentId()`) actually correct?**
  _`queryOne()` has 54 INFERRED edges - model-reasoned connections that need verification._
- **Are the 9 inferred relationships involving `recordWebhookDelivery()` (e.g. with `main()` and `POST()`) actually correct?**
  _`recordWebhookDelivery()` has 9 INFERRED edges - model-reasoned connections that need verification._