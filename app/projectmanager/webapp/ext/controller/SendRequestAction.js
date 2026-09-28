/* global BroadcastChannel */
sap.ui.define([
    "sap/m/MessageBox",
    "sap/m/MessageToast",
    "sap/m/Dialog",
    "sap/m/Text",
    "sap/m/Button",
    "sap/ui/core/Element"
], function (MessageBox, MessageToast, Dialog, Text, Button, Element) {
    "use strict";

    var ACTION = "HRService.sendRequest";
    var CHANNEL = "osm-chat-members";
    var WAIT_TIMEOUT_MS = 3 * 60 * 1000;

    function closePopup(popup) {
        try { if (popup && !popup.closed) popup.close(); } catch { /* cross-origin */ }
    }

    function waitForResult(ticket, popup) {
        return new Promise(function (resolve) {
            var channel = null;
            var done = false;
            var dialog;
            var timer;

            function onWindowMessage(event) {
                if (event.origin === window.location.origin) onData(event.data);
            }

            function finish(result) {
                if (done) return;
                done = true;
                clearTimeout(timer);
                window.removeEventListener("message", onWindowMessage);
                if (channel) channel.close();
                dialog.close();
                dialog.destroy();
                resolve(result);
            }

            function onData(data) {
                if (data && data.type === CHANNEL && data.ticket === ticket) finish(data);
            }

            try {
                channel = new BroadcastChannel(CHANNEL);
                channel.onmessage = function (event) { onData(event.data); };
            } catch { /* old browser: rely on window.postMessage */ }
            window.addEventListener("message", onWindowMessage);
            timer = setTimeout(function () { finish({ error: "timeout" }); }, WAIT_TIMEOUT_MS);

            dialog = new Dialog({
                title: "Google Chat",
                type: "Message",
                content: new Text({ text: "Confirm access in the Google window to add the RMs to the project chat." }),
                beginButton: new Button({
                    text: "Continue without adding",
                    press: function () {
                        closePopup(popup);
                        finish({ error: "skipped" });
                    }
                })
            });
            dialog.open();
        });
    }

    async function addRmsToChat(positionIds, popup) {
        var response = await fetch("/api/chat-members/authorize", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ positionIds: positionIds })
        });
        var data = await response.json().catch(function () { return {}; });

        if (!response.ok || !data.url) {
            closePopup(popup);
            return { skipped: true, message: data.message || data.error };
        }

        popup.location.href = data.url;
        return waitForResult(data.ticket, popup);
    }

    var ERROR_MESSAGES = {
        access_denied: "Google access was declined — RMs were not added to the project chat.",
        timeout: "Google authorization timed out — RMs were not added to the project chat.",
        skipped: null
    };

    function showSummary(result) {
        if (!result) return;
        if (result.skipped) {
            if (result.message) MessageToast.show(result.message);
            return;
        }
        if (result.error) {
            var message = Object.prototype.hasOwnProperty.call(ERROR_MESSAGES, result.error)
                ? ERROR_MESSAGES[result.error]
                : result.error;
            if (message) MessageBox.warning(message);
            return;
        }

        var byStatus = { added: [], already: [], invited: [], error: [] };
        (result.results || []).forEach(function (r) {
            (byStatus[r.status] || byStatus.error).push(r);
        });
        var emails = function (list) { return list.map(function (r) { return r.email; }).join(", "); };

        if (byStatus.invited.length || byStatus.error.length) {
            var lines = [];
            if (byStatus.added.length) lines.push("Added to the chat: " + emails(byStatus.added));
            if (byStatus.invited.length) {
                lines.push("Invited (must accept the invitation in Google Chat): " + emails(byStatus.invited));
            }
            byStatus.error.forEach(function (r) { lines.push("Not added " + r.email + ": " + r.reason); });
            MessageBox.warning(lines.join("\n\n"), { title: "Google Chat" });
        } else if (byStatus.added.length) {
            MessageToast.show("Added to the project chat: " + emails(byStatus.added));
        }
    }

    function clearSelection(contexts) {
        var binding = contexts[0] && contexts[0].getBinding();
        if (!binding) return;
        Element.registry.filter(function (control) {
            return control.isA("sap.ui.mdc.Table") && control.getRowBinding && control.getRowBinding() === binding;
        }).forEach(function (table) { table.clearSelection(); });
    }

    return {
        isEnabled: function (oContext, aSelectedContexts) {
            var selected = aSelectedContexts || [];
            if (!selected.length) return false;
            return Promise.all(selected.map(function (ctx) { return ctx.requestProperty("isSendRequestEnabled"); }))
                .then(function (flags) { return flags.some(function (flag) { return flag === true; }); })
                .catch(function () { return false; });
        },

        onSendRequest: function (oContext, aSelectedContexts) {
            var editFlow = this.editFlow;
            var selected = aSelectedContexts || [];
            if (!selected.length) {
                MessageToast.show("Select at least one position.");
                return;
            }

            var useGoogle = sessionStorage.getItem("authType") === "KEYCLOAK";
            var popup = useGoogle ? window.open("", "osm-google-chat", "width=520,height=680") : null;
            if (useGoogle && !popup) {
                MessageToast.show("Allow pop-ups for this site to add RMs to the project chat.");
            }

            Promise.all(selected.map(function (ctx) { return ctx.requestProperty("isSendRequestEnabled"); }))
                .then(function (flags) {
                    var contexts = selected.filter(function (ctx, i) { return flags[i] !== false; });
                    if (!contexts.length) {
                        closePopup(popup);
                        MessageToast.show("Only positions in Draft status can be sent.");
                        return null;
                    }

                    var chatStep = popup
                        ? addRmsToChat(contexts.map(function (ctx) { return ctx.getProperty("ID"); }), popup)
                            .catch(function (e) {
                                closePopup(popup);
                                return { error: e.message };
                            })
                        : Promise.resolve(null);

                    return chatStep.then(function (result) {
                        showSummary(result);
                        return editFlow.invokeAction(ACTION, {
                            contexts: contexts,
                            invocationGrouping: "ChangeSet",
                            label: "Send Request"
                        }).then(function () { clearSelection(contexts); });
                    });
                })
                .catch(function (e) {
                    closePopup(popup);
                    console.warn("Send Request failed", e);
                });
        }
    };
});
