document.addEventListener("DOMContentLoaded", async function () {
    const showPanel = document.getElementById("showPanel");
    const enableFill = document.getElementById("enableFill");
    const enableAutoSend = document.getElementById("enableAutoSend");
    const openPanelBtn = document.getElementById("openPanelBtn");
    const clearCardsBtn = document.getElementById("clearCardsBtn");
    const pageStatus = document.getElementById("pageStatus");
    const modeText = document.getElementById("modeText");

    const settings = await chrome.storage.sync.get({
        showPanel: true,
        enableFill: true,
        enableAutoSend: false
    });

    showPanel.checked = settings.showPanel;
    enableFill.checked = settings.enableFill;
    enableAutoSend.checked = settings.enableAutoSend;

    updateModeText();

    const pingResult = await sendMessageToPage({
        type: "PING"
    });

    if (pingResult && pingResult.ok) {
        pageStatus.innerText = "已连接";
    } else {
        pageStatus.innerText = "未连接";
    }

    showPanel.addEventListener("change", async function () {
        await chrome.storage.sync.set({
            showPanel: showPanel.checked
        });

        await sendMessageToPage({
            type: "UPDATE_SETTINGS",
            payload: {
                showPanel: showPanel.checked
            }
        });
    });

    enableFill.addEventListener("change", async function () {
        await chrome.storage.sync.set({
            enableFill: enableFill.checked
        });

        await sendMessageToPage({
            type: "UPDATE_SETTINGS",
            payload: {
                enableFill: enableFill.checked
            }
        });

        updateModeText();
    });

    enableAutoSend.addEventListener("change", async function () {
        await chrome.storage.sync.set({
            enableAutoSend: enableAutoSend.checked
        });

        await sendMessageToPage({
            type: "UPDATE_SETTINGS",
            payload: {
                enableAutoSend: enableAutoSend.checked
            }
        });

        updateModeText();
    });

    openPanelBtn.addEventListener("click", async function () {
        await sendMessageToPage({
            type: "TOGGLE_PANEL"
        });
    });

    clearCardsBtn.addEventListener("click", async function () {
        await sendMessageToPage({
            type: "CLEAR_CARDS"
        });
    });

    function updateModeText() {
        if (enableAutoSend.checked) {
            modeText.innerText = "自动";
            return;
        }

        if (enableFill.checked) {
            modeText.innerText = "半自动";
            return;
        }

        modeText.innerText = "只推荐";
    }
});

async function sendMessageToPage(message) {
    try {
        const tabs = await chrome.tabs.query({
            active: true,
            currentWindow: true
        });

        if (!tabs || !tabs[0] || !tabs[0].id) {
            return null;
        }

        return await chrome.tabs.sendMessage(tabs[0].id, message);
    } catch (error) {
        return null;
    }
}