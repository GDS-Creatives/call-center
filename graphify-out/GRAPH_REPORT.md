# Graph Report - call-center  (2026-12-19)

## Corpus Check
- 821 files · ~1,436,427 words
- Verdict: corpus is large enough that graph structure adds value.

## Summary
- 2376 nodes · 2744 edges · 71 communities detected
- Extraction: 79% EXTRACTED · 21% INFERRED · 0% AMBIGUOUS · INFERRED: 568 edges (avg confidence: 0.8)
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
- [[_COMMUNITY_Community 41|Community 41]]
- [[_COMMUNITY_Community 46|Community 46]]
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
- [[_COMMUNITY_Community 69|Community 69]]
- [[_COMMUNITY_Community 70|Community 70]]
- [[_COMMUNITY_Community 71|Community 71]]
- [[_COMMUNITY_Community 73|Community 73]]
- [[_COMMUNITY_Community 75|Community 75]]
- [[_COMMUNITY_Community 85|Community 85]]
- [[_COMMUNITY_Community 90|Community 90]]
- [[_COMMUNITY_Community 92|Community 92]]
- [[_COMMUNITY_Community 104|Community 104]]
- [[_COMMUNITY_Community 107|Community 107]]
- [[_COMMUNITY_Community 108|Community 108]]
- [[_COMMUNITY_Community 112|Community 112]]
- [[_COMMUNITY_Community 113|Community 113]]
- [[_COMMUNITY_Community 115|Community 115]]
- [[_COMMUNITY_Community 118|Community 118]]
- [[_COMMUNITY_Community 126|Community 126]]
- [[_COMMUNITY_Community 127|Community 127]]
- [[_COMMUNITY_Community 128|Community 128]]
- [[_COMMUNITY_Community 265|Community 265]]

## God Nodes (most connected - your core abstractions)
1. `showToast()` - 119 edges
2. `query()` - 86 edges
3. `queryOne()` - 52 edges
4. `emailLayout()` - 20 edges
5. `transaction()` - 17 edges
6. `recordWebhookDelivery()` - 17 edges
7. `refresh()` - 16 edges
8. `refresh()` - 14 edges
9. `WalletEntryRepository` - 14 edges
10. `POST()` - 13 edges

## Surprising Connections (you probably didn't know these)
- `toggleActive()` --calls--> `showToast()`  [INFERRED]
  src\app\dashboard\admin\plans\page.tsx → src\lib\use-toast.ts
- `deletePlan()` --calls--> `showToast()`  [INFERRED]
  src\app\dashboard\admin\plans\page.tsx → src\lib\use-toast.ts
- `handleApplySavedView()` --calls--> `showToast()`  [INFERRED]
  src\app\dashboard\calls\page.tsx → src\lib\use-toast.ts
- `simulateCall()` --calls--> `showToast()`  [INFERRED]
  src\app\dashboard\calls\page.tsx → src\lib\use-toast.ts
- `function()` --calls--> `showToast()`  [INFERRED]
  src\app\dashboard\calls\page.tsx → src\lib\use-toast.ts

## Communities

### Community 0 - "Community 0"
Cohesion: 0.01
Nodes (48): AffiliateRepository, AgencyRepository, AgentFeeRepository, AgentSubscriptionRepository, BidOverrideRepository, BlogPostRepository, CallEventRepository, listNotes() (+40 more)

### Community 1 - "Community 1"
Cohesion: 0.01
Nodes (117): handleCreate(), handleDelete(), handleContactAdmin(), handleJoin(), consentRequestBody(), handleTopUp(), refresh(), toggleConsent() (+109 more)

### Community 2 - "Community 2"
Cohesion: 0.03
Nodes (55): assertTransition(), canTransition(), isTerminal(), readsForbiddenFlag(), walk(), selectAgent(), decodeClientState(), publishCallEvent() (+47 more)

### Community 3 - "Community 3"
Cohesion: 0.05
Nodes (55): appendAccessLog(), buildAccessLogCountQuery(), buildAccessLogReadQuery(), buildAccessLogWhere(), buildWebhookEventWhere(), check(), main(), section() (+47 more)

### Community 4 - "Community 4"
Cohesion: 0.05
Nodes (45): uploadRequest(), req(), buildCallsListSql(), CallRepository, sqlFor(), main(), main(), decryptSecret() (+37 more)

### Community 5 - "Community 5"
Cohesion: 0.08
Nodes (52): getTransport(), sendEmail(), smtpConfigured(), agencyInviteEmail(), agentApprovedEmail(), agentWelcomeEmail(), appBaseUrl(), ctaButton() (+44 more)

### Community 6 - "Community 6"
Cohesion: 0.06
Nodes (40): billingModeToFlag(), parseAmountToCents(), adjustmentSignature(), applyImport(), buildCreditImportBody(), classifyBulkImportResult(), createImportErrorState(), createImportSuccessState() (+32 more)

### Community 7 - "Community 7"
Cohesion: 0.07
Nodes (33): datePresetForFilters(), dateRangeForPreset(), formatDateInput(), applyDatePreset(), function(), handleApplySavedView(), handleDeleteSavedView(), handleExport() (+25 more)

### Community 8 - "Community 8"
Cohesion: 0.05
Nodes (19): toExportRow(), driveFileId(), drivePreviewUrl(), formatCents(), signedAmount(), signedCents(), appendFilters(), buildPaymentsExportUrl() (+11 more)

### Community 9 - "Community 9"
Cohesion: 0.05
Nodes (19): generateMetadata(), DashboardPage(), requireCallAccess(), scopeFor(), AdminLogsPage(), apiHandler(), clearAuthCache(), fail() (+11 more)

### Community 10 - "Community 10"
Cohesion: 0.11
Nodes (31): hashPhone(), normalizeE164(), evaluatePingGuarded(), GET(), POST(), queryFields(), check(), main() (+23 more)

### Community 11 - "Community 11"
Cohesion: 0.09
Nodes (27): GET(), isLoginRequest(), POST(), readLoginOutcome(), unavailable(), clientIp(), clientIpCandidates(), clientIpDetails() (+19 more)

### Community 12 - "Community 12"
Cohesion: 0.08
Nodes (23): findAgentAgencyIds(), findForAgency(), findForAgent(), findForCampaign(), findRoutableAgencyIds(), replaceForCampaign(), transaction(), chargeAgentFee() (+15 more)

### Community 13 - "Community 13"
Cohesion: 0.08
Nodes (19): focusLogsTab(), loadDirectories(), logsTabUrl(), moveTab(), nextLogsTab(), selectTab(), listOf(), loadAgencyOptions() (+11 more)

### Community 14 - "Community 14"
Cohesion: 0.1
Nodes (23): assignRowKeys(), canonicalField(), fileBatchId(), findColumn(), fingerprintRows(), parseCreditCsv(), parseCsvRecords(), rotr() (+15 more)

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
Cohesion: 0.18
Nodes (12): feeAgentWalletDebitEnabled(), feeAutochargeConfig(), feeAutochargeSweepEnabled(), parseFeeAutochargeFlag(), positiveIntegerOrDefault(), amountNumber(), parseJobData(), processFeeAutochargeJob() (+4 more)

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
Cohesion: 0.36
Nodes (5): buildSetupSteps(), formatSetupCurrency(), isSetupStatusData(), isStringArray(), readSetupResponse()

### Community 38 - "Community 38"
Cohesion: 0.43
Nodes (6): canGoOnline(), fundingStatus(), liveCampaignPrices(), onlineBlockers(), getSetupAggregates(), getSetupStatus()

### Community 39 - "Community 39"
Cohesion: 0.38
Nodes (3): enumerate(), onChange(), startMic()

### Community 40 - "Community 40"
Cohesion: 0.38
Nodes (4): isDismissKey(), nextFocusIndex(), focusableElements(), handleKeyDown()

### Community 41 - "Community 41"
Cohesion: 0.52
Nodes (6): create(), findById(), findMany(), fullTable(), softDelete(), update()

### Community 46 - "Community 46"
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

### Community 69 - "Community 69"
Cohesion: 0.5
Nodes (2): CanAccess(), usePermission()

### Community 70 - "Community 70"
Cohesion: 0.5
Nodes (1): AgentPlanRepository

### Community 71 - "Community 71"
Cohesion: 0.5
Nodes (1): DispositionPayoutRepository

### Community 73 - "Community 73"
Cohesion: 0.67
Nodes (2): liveCampaigns(), staleUnfundedAgent()

### Community 75 - "Community 75"
Cohesion: 0.5
Nodes (1): RetreaverError

### Community 85 - "Community 85"
Cohesion: 1.0
Nodes (2): failureResponse(), statusForOutcome()

### Community 90 - "Community 90"
Cohesion: 1.0
Nodes (2): GET(), pendingMigrations()

### Community 92 - "Community 92"
Cohesion: 0.67
Nodes (1): isAdmin()

### Community 104 - "Community 104"
Cohesion: 1.0
Nodes (2): handleTimeUpdate(), sendProgress()

### Community 107 - "Community 107"
Cohesion: 1.0
Nodes (2): Sparkline(), useReducedMotion()

### Community 108 - "Community 108"
Cohesion: 1.0
Nodes (2): xAt(), yAt()

### Community 112 - "Community 112"
Cohesion: 1.0
Nodes (2): assertSpendableBalance(), walletBalance()

### Community 113 - "Community 113"
Cohesion: 0.67
Nodes (1): SmsSendError

### Community 115 - "Community 115"
Cohesion: 1.0
Nodes (2): findBetterAuthMigration(), seed()

### Community 118 - "Community 118"
Cohesion: 0.67
Nodes (1): FeatureRequestRepository

### Community 126 - "Community 126"
Cohesion: 1.0
Nodes (2): ensurePlatformMembership(), membershipAgency()

### Community 127 - "Community 127"
Cohesion: 0.67
Nodes (1): RetreaverError

### Community 128 - "Community 128"
Cohesion: 1.0
Nodes (2): checkTelnyxConnection(), telnyxPresence()

### Community 265 - "Community 265"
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
- **Thin community `Community 69`** (4 nodes): `CanAccess()`, `usePermission()`, `can-access.tsx`, `use-permission.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 70`** (4 nodes): `AgentPlanRepository`, `.findActive()`, `.findByAgency()`, `agent-plans.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 71`** (4 nodes): `DispositionPayoutRepository`, `.findByAgency()`, `.upsert()`, `disposition-payouts.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 73`** (4 nodes): `fundedAgent()`, `liveCampaigns()`, `staleUnfundedAgent()`, `agent-funding.test.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 75`** (4 nodes): `call()`, `RetreaverError`, `.constructor()`, `phase5.test.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 85`** (3 nodes): `failureResponse()`, `statusForOutcome()`, `route.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 90`** (3 nodes): `GET()`, `pendingMigrations()`, `route.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 92`** (3 nodes): `isAdmin()`, `route.ts`, `route.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 104`** (3 nodes): `page.tsx`, `handleTimeUpdate()`, `sendProgress()`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 107`** (3 nodes): `Sparkline()`, `useReducedMotion()`, `sparkline.tsx`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 108`** (3 nodes): `xAt()`, `yAt()`, `Analytics.tsx`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 112`** (3 nodes): `assertSpendableBalance()`, `walletBalance()`, `ledger.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 113`** (3 nodes): `SmsSendError`, `.constructor()`, `sms.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 115`** (3 nodes): `findBetterAuthMigration()`, `seed()`, `seed.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 118`** (3 nodes): `FeatureRequestRepository`, `.incrementVotes()`, `feature-requests.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 126`** (3 nodes): `ensurePlatformMembership()`, `membershipAgency()`, `platform-agency.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 127`** (3 nodes): `RetreaverError`, `.constructor()`, `retreaver-campaigns.test.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 128`** (3 nodes): `checkTelnyxConnection()`, `telnyxPresence()`, `telnyx.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 265`** (2 nodes): `LeadNoteRepository`, `lead-notes.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `showToast()` connect `Community 1` to `Community 6`, `Community 7`, `Community 8`, `Community 15`, `Community 18`, `Community 22`, `Community 23`, `Community 25`?**
  _High betweenness centrality (0.159) - this node is a cross-community bridge._
- **Why does `query()` connect `Community 0` to `Community 2`, `Community 3`, `Community 4`, `Community 5`, `Community 9`, `Community 12`, `Community 14`, `Community 20`, `Community 21`, `Community 54`?**
  _High betweenness centrality (0.102) - this node is a cross-community bridge._
- **Are the 118 inferred relationships involving `showToast()` (e.g. with `handleSubmit()` and `handleSubmit()`) actually correct?**
  _`showToast()` has 118 INFERRED edges - model-reasoned connections that need verification._
- **Are the 84 inferred relationships involving `query()` (e.g. with `main()` and `main()`) actually correct?**
  _`query()` has 84 INFERRED edges - model-reasoned connections that need verification._
- **Are the 51 inferred relationships involving `queryOne()` (e.g. with `main()` and `.findByAgentId()`) actually correct?**
  _`queryOne()` has 51 INFERRED edges - model-reasoned connections that need verification._
- **Are the 15 inferred relationships involving `transaction()` (e.g. with `replaceForCampaign()` and `.setStatus()`) actually correct?**
  _`transaction()` has 15 INFERRED edges - model-reasoned connections that need verification._
- **What connects `Rebuild the graphify code graph, forcing the overwrite.  WHY THIS EXISTS -------`, `Always overwrite graph.json (the node-count guard is bypassed).`, `LeadNoteRepository` to the rest of the system?**
  _3 weakly-connected nodes found - possible documentation gaps or missing edges._