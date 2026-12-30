"""Field lists for the complete review package (reference: cs-records.js DEMO_SCHEMAS). Only what is named here can leave the desk in that file."""

DATASETS = {k: tuple(v.split()) for k, v in {
    "customers": (
        "mergedInto financialReference reviewOptOutStores provisional id name email phone country aliases version history createdAt updatedAt reviewOptOut emailOptOut unsubscribed reviewBlocked "
        "reviewPreferenceVersion reviewPreferenceHistory "),
    "users": (
        "id name email roles scope status extraDownloadMarkets downloadRevision "),
    "roles": (
        "id name grants builtin "),
    "categories": (
        "id name queryTypeId parentId active deleted classificationMarker selectable "),
    "masters": (
        "routing routeHistory id name active deleted sku brand capacity capacityId aliases "),
    "serviceRequests": (
        "escalatedAt repeat repeatApproval linkedContacts allocation cancel stop executionHistory executionVersion proof alternativeRequestId orderSnapshot submittedScope restoredRequestId rejectedRevisionId "
        "affectedProduct actorRole shipment previousId decisionVersion decisionReason exceptionReason decidedAt answer answeredAt answerHistory waiver requestedAt itemLines replacementLines requesterId "
        "approverId id ticketId kind revision status reason condition items owner ownerId due actor actorId final lines replacementPath originalRequestId returnId approvedScope approval decisionHistory history "
        "createdAt updatedAt cancellation scope supersededBy rejectionAcknowledged decisionNotes execution refundTreatment refundEligibilityEvidence stockStatus dispatchEvidence customerNotice "
        "replacementConfirmed confirmation "),
    "returns": (
        "registeredAt dateChecks dispatchEvidence dispatchedAt dispatchLines id ticketId requestId rma warehouse stage tracking owner ownerId due items proof sent dispatch receiptHistory receipts history "
        "waivers waiverHistory inspection inspectionHistory dispatchHistory shipments receivedAt receivedBy createdAt updatedAt receiptVersion inspectionScope condition hold holdHistory "),
    "returnWaivers": (
        "owner due version roles id ticketId returnId requestId rma revision status reason evidence outcome requesterId requestedBy requestedAt ownerId dueAt actorId actor decisionAt decidedAt decisionBy "
        "decisionNote customerNotice remainingSnapshot receiptSnapshot snapshot scope lines items customerReason history createdAt updatedAt "),
    "refunds": (
        "release proposedBalance requestedAt country requesterId sourceHistoryIncomplete sourceOrder id ticketId requestId requestRevision customerId brand order orderKey ledgerId orderLedgerId "
        "ledgerBaseVersion currency goods shipping paid attempts attempt authorization history version revision status final reason evidence approverId requestedScope proposedOrderCap decisionNote amendment "
        "sharedOrderBalance orderLedger "),
    "disputes": (
        "paymentReference capturedAmount providerPaymentId kind brand country sourceOrderId storeId latestSubmissionAt lastProviderUpdate submissionIds settlement bankCredit externalReference orderReference "
        "createdBy notes nextCheck providerClosedAt submittedAt synthetic providerDeadline version id ticketId orderNumber provider reference status owner ownerId due proof submitted history customerNotice "
        "noticeHistory createdAt updatedAt amount currency "),
    "followups": (
        "safetyReview paymentReview caseDueAt questionDueAt recoveryDueAt createdAt callObligations id backupId ticketId questionId sourceType sourceId step title ownerId originalDueAt dueAt firstMissedAt "
        "ownerAtFirstMiss completedAt completionRecordedAt cancelledAt status remindAt coverage outcome history "),
    "corrections": (
        "phone plan source otherId needsFinance financeReviewerId reviewedAt reviewedById ownerId id ticketId customerId field before after value order email status reason requester requestedBy requestedById "
        "actor actorId note baseVersion history at createdAt decidedAt "),
    "unmatchedParcels": (
        "warehouseTimeZone recordedAt reference owner due matchHistory returnId matchedAt id ticketId rma tracking warehouse items proof status receivedAt ownerId history matchSnapshot "),
    "knowledge": (
        "id version status title body storeId language productId categoryId reviewDueAt ownerId synthetic sourceLabel createdAt updatedAt publishedAt publishedVersion publishedSnapshot archivedAt history "),
    "aiDrafts": (
        "id version ticketId storeId status text originalText edited language ticketVersion settingsVersion provider model promptVersion templateVersion requiresHandoff handoffReason handoffReasons createdAt "
        "updatedAt createdBy generatedBy reviewedBy usedActor approvedAt approvedBy rejectedAt rejectedBy usedAt usedBy reviewReason sources history simulation sourceLabel "),
    "aiSettings": (
        "version provider mode globalPaused knowledgeRequired autoSend autoClose autoReviews liveConnected simulation updatedAt updatedBy "),
    "reviews": (
        "previousStopChecks providerResultAt stopCheck reviewHold sendBy skippedAt id ticketId customerId customerName email storeId type status sourceOrderId sourceLineId orderId lineId productId "
        "productHandle fulfilledAt sourceVersion identityVerification scope targetKey target targetUrl to subject body language templateId templateVersion sender version orderEvidence history createdAt "
        "createdBy requestedAt queuedAt submittedAt resultAt pausedAt pauseReason cancelledAt actorId actor suppressed reason demo linkSetupRequired providerSubmissionSupported channel deliveryStatus "
        "vendorCheckRequired providerEligibility "),
    "reviewSuppressions": (
        "id customerId email aliases storeId type productId orderId reason actorId actor at "),
    "shopifyOrders": (
        "paymentBalance id storeId name sourceDomain currency customer lines createdAt fulfilledAt sourceUpdatedAt lastCheckedAt version paymentStatus fulfillmentStatus customerDataStatus cancelled refunded "
        "synthetic "),
    "shopifyConnections": (
        "id name country market domain email currency language source mode canonicalHost accessConfigured setupStatus status readAllOrders lastCheckedAt lastAttemptAt lastError refreshHistory "),
    "mailboxes": (
        "effectiveHistoryStart id storeId name email country status lastSyncedAt simulated liveConnected "),
    "gmailSetup": (
        "effectiveHistoryStart id version status email authorisedEmail separateMailbox historyStart routingStoreId includeSpam includeTrash liveConnected simulation test history createdAt updatedAt updatedBy "),
    "aiSetup": (
        "id version provider modelPreset monthlyBudgetUSD status test liveConnected simulation history createdAt updatedAt updatedBy "),
    "calls": (
        "wrongNumber wrongNumberCorrection safetyReviewTaskId cancelledAt cancellationReason linkCandidateCustomerIds identityCheckedAt continuedTaskId id callUuid providerCallId requestId direction phone "
        "marketId originalAgentUserId agentUserId providerAgentId customerId ticketId candidateCustomerIds identityState identityEvidence status version disposition note createdAt updatedAt endedAt events "
        "history followupRequired followupCompletedAt followupOutcome simulated "),
    "callSettings": (
        "version enabledMarkets agentUserId providerAgentId dailyPlanningVolume mode liveConnected "),
    "callEvents": (
        "at actorId actor type before after eventId callUuid outcome note handoverReason "),
    "audit": (
        "historicalReason historicalReference correctedFrom emailMessageId questionId taskId id ticketId at recordedAt actorId actor type text action reason detail storeId draftId status simulation before "
        "after handoff edited "),
    "importBatches": (
        "id name status createdAt actorId rows preview duplicates errors history "),
}.items()}

# Names allowed deeper inside a record, in addition to every name above.
_DEEPER = (
    "acceptanceNote accepted acceptedAt acceptedBy acknowledged acknowledgedAt acknowledgedBy activeId afterSnapshot allocations approvedAmount approvedGoods approvedShipping approvedText approvedWaived "
    "attemptId authorisedScope available awaitingVerification balance basis beforeSnapshot blocked callbackCallId callbackRestored callId cancellationConfirmed cap capturedAt capturedBy caseProductId "
    "category categorySnapshot checkedAt checkedBalance checks childId childName claimVersion closedAt cloudtalkAgentId conflict contactBasis correctionReason courtesyOnly creditDisputeId customerNotified "
    "customerOutcome dataCoverage deadline decidedBy decidedById decision dispatchKey displayName disputeId draftVersion dueBy earlyApproved editedAfterApproval editedBeforeApproval editedFromOriginal "
    "eligible error escalation evidenceAt evidenceBy evidenceId evidenceIds excluded expected expectedBy fields finalConfirmedAt finalText fromId generatedAt guest handle imported importedBaseline "
    "inspected inspectedAt inspectedBy inspectionRequired inspectionResult invalidatedAt invalidatedBy invalidationReason invitationId issue item itemId key keyStatus label leadId line lineLimits manual "
    "manualBalance matchedBy maxAmount method modelCalled newDueAt newOwnerId newStatus notificationAt occurredAt oldStatus orderDate orderName originalCap originalScope otherAuthorisations outstanding "
    "parentName path paymentReviewTaskId permittedCountries portalCustomerId portalProductId portalUserId previousAgentUserId previousStatus previousTaskId prior priorRequestId priorShipment product "
    "productIds proofAt proofBy proposal proposed providerPreference publishedBy purchased quantities quantity queryTypeName queue raisedBy realSpendUSD receiptId receiptScope received "
    "reconciliationEvidence recordedBy reflectedReferences refundId refundRevision relationshipEvidence remaining remainingAtRequest reportedResult requestedAmount requiredReceipt requiresOutcome "
    "requiresReview reserved restored restoredAt result retainedPublishedVersion returnedItem returnedQuantity reviewNote revisedAt routeProof safetyTaskIds schemaVersion scopeKey sentBy service setupId "
    "shift signal size sourceCustomerId sourceDueAt sourceEvidence sourceFirstMissedAt sourceOriginalDueAt sourceOwnerAtFirstMiss sourceOwnerId sourceProof sourceRequestId sourceTaskId sourceTitle storeIds "
    "subtotal supportEmail ticketIds toId total triageStatus unclassified units updates urgent userId verifiedAt verifiedBy waived waivedAt waiverId waiverQuantity warning wrongNumberReason "
)
NESTED = frozenset(_DEEPER.split()) | {name for names in DATASETS.values() for name in names}
