/**
 * Proof of Existence — Stellar Soroban dApp
 * Frontend Application Logic
 *
 * Features:
 * - SHA-256 hashing via Web Crypto API (client-side, file never leaves browser)
 * - Soroban smart contract interaction via Stellar JS SDK
 * - Drag & drop file upload with visual feedback
 */

// ============================================
// Configuration & State
// ============================================

const state = {
    storeHash: null,
    verifyHash: null,
};

function getConfig() {
    return {
        rpcUrl: document.getElementById('rpc-url').value.trim(),
        networkPassphrase: document.getElementById('network-passphrase').value.trim(),
        contractId: document.getElementById('contract-id').value.trim(),
        secretKey: document.getElementById('secret-key').value.trim(),
    };
}

// ============================================
// SHA-256 Hashing (Web Crypto API)
// ============================================

async function computeSHA256(file) {
    const buffer = await file.arrayBuffer();
    const hashBuffer = await crypto.subtle.digest('SHA-256', buffer);
    const hashArray = new Uint8Array(hashBuffer);
    const hashHex = Array.from(hashArray)
        .map(b => b.toString(16).padStart(2, '0'))
        .join('');
    return { hashHex, hashArray };
}

function formatFileSize(bytes) {
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
    return (bytes / (1024 * 1024)).toFixed(2) + ' MB';
}

// ============================================
// Stellar / Soroban Integration
// ============================================

/**
 * Build and submit a Soroban contract invocation transaction.
 * Uses the Stellar JS SDK loaded via CDN (global StellarSdk).
 */
async function invokeContract(functionName, args) {
    const config = getConfig();

    if (!config.contractId) throw new Error('Please enter a Contract ID in the configuration panel.');
    if (!config.secretKey) throw new Error('Please enter a Secret Key in the configuration panel.');

    const {
        Keypair,
        Contract,
        SorobanRpc,
        TransactionBuilder,
        Networks,
        BASE_FEE,
        xdr,
        nativeToScVal,
        Address,
    } = StellarSdk;

    const server = new SorobanRpc.Server(config.rpcUrl);
    const keypair = Keypair.fromSecret(config.secretKey);
    const publicKey = keypair.publicKey();

    // Load account
    const account = await server.getAccount(publicKey);

    // Build the contract reference
    const contract = new Contract(config.contractId);

    // Build the transaction
    const tx = new TransactionBuilder(account, {
        fee: BASE_FEE,
        networkPassphrase: config.networkPassphrase,
    })
        .addOperation(contract.call(functionName, ...args))
        .setTimeout(30)
        .build();

    // Simulate to get the resource footprint
    const simulated = await server.simulateTransaction(tx);

    if (SorobanRpc.Api.isSimulationError(simulated)) {
        throw new Error(`Simulation failed: ${simulated.error}`);
    }

    // Assemble the transaction with simulation results
    const preparedTx = SorobanRpc.assembleTransaction(tx, simulated).build();

    // Sign
    preparedTx.sign(keypair);

    // Submit
    const sendResponse = await server.sendTransaction(preparedTx);

    if (sendResponse.status === 'ERROR') {
        throw new Error(`Transaction submission failed: ${sendResponse.errorResult}`);
    }

    // Poll for result
    let getResponse;
    let attempts = 0;
    const maxAttempts = 30;

    do {
        await new Promise(resolve => setTimeout(resolve, 1000));
        getResponse = await server.getTransaction(sendResponse.hash);
        attempts++;
    } while (getResponse.status === 'NOT_FOUND' && attempts < maxAttempts);

    if (getResponse.status === 'SUCCESS') {
        return getResponse;
    } else {
        throw new Error(`Transaction failed with status: ${getResponse.status}`);
    }
}

/**
 * Convert a hex hash string to Soroban ScVal BytesN<32>
 */
function hashToScVal(hashHex) {
    const bytes = new Uint8Array(32);
    for (let i = 0; i < 32; i++) {
        bytes[i] = parseInt(hashHex.substring(i * 2, i * 2 + 2), 16);
    }
    return StellarSdk.nativeToScVal(bytes, { type: 'bytes' });
}

/**
 * Convert a secret key to an Address ScVal
 */
function addressScVal(secretKey) {
    const keypair = StellarSdk.Keypair.fromSecret(secretKey);
    return new StellarSdk.Address(keypair.publicKey()).toScVal();
}

// ============================================
// Store Hash Flow
// ============================================

async function handleStoreFile(file) {
    const hashDisplay = document.getElementById('store-hash-display');
    const hashValue = document.getElementById('store-hash-value');
    const fileInfo = document.getElementById('store-file-info');
    const storeBtn = document.getElementById('store-btn');

    try {
        const { hashHex } = await computeSHA256(file);
        state.storeHash = hashHex;

        hashValue.textContent = hashHex;
        fileInfo.textContent = `${file.name} — ${formatFileSize(file.size)}`;
        hashDisplay.style.display = 'block';
        storeBtn.disabled = false;
    } catch (err) {
        showResult('store-result', 'error', 'Hashing Error', err.message);
    }
}

async function storeHashOnChain() {
    const storeBtn = document.getElementById('store-btn');

    if (!state.storeHash) return;

    storeBtn.classList.add('loading');
    storeBtn.disabled = true;
    hideResult('store-result');

    try {
        const config = getConfig();
        const args = [
            addressScVal(config.secretKey),
            hashToScVal(state.storeHash),
        ];

        const result = await invokeContract('store_hash', args);

        showResult(
            'store-result',
            'success',
            '✓ Hash Registered Successfully',
            `Transaction: ${result.latestLedger}<br>Hash: ${state.storeHash}`
        );
    } catch (err) {
        showResult('store-result', 'error', 'Registration Failed', err.message);
    } finally {
        storeBtn.classList.remove('loading');
        storeBtn.disabled = false;
    }
}

// ============================================
// Verify Hash Flow
// ============================================

async function handleVerifyFile(file) {
    const hashDisplay = document.getElementById('verify-hash-display');
    const hashValue = document.getElementById('verify-hash-value');
    const fileInfo = document.getElementById('verify-file-info');
    const verifyBtn = document.getElementById('verify-btn');

    try {
        const { hashHex } = await computeSHA256(file);
        state.verifyHash = hashHex;

        hashValue.textContent = hashHex;
        fileInfo.textContent = `${file.name} — ${formatFileSize(file.size)}`;
        hashDisplay.style.display = 'block';
        verifyBtn.disabled = false;

        // Also populate the text input
        document.getElementById('verify-hash-input').value = hashHex;
    } catch (err) {
        showResult('verify-result', 'error', 'Hashing Error', err.message);
    }
}

async function verifyHashOnChain() {
    const verifyBtn = document.getElementById('verify-btn');
    const hashInput = document.getElementById('verify-hash-input').value.trim();
    const hashToVerify = state.verifyHash || hashInput;

    if (!hashToVerify || hashToVerify.length !== 64) {
        showResult('verify-result', 'error', 'Invalid Hash', 'Please provide a valid 64-character SHA-256 hash.');
        return;
    }

    verifyBtn.classList.add('loading');
    verifyBtn.disabled = true;
    hideResult('verify-result');

    try {
        const config = getConfig();

        if (!config.contractId) throw new Error('Please enter a Contract ID in the configuration panel.');
        if (!config.rpcUrl) throw new Error('Please enter an RPC URL in the configuration panel.');

        // For verify, we can use simulateTransaction (read-only, no signing required)
        const {
            Keypair,
            Contract,
            SorobanRpc,
            TransactionBuilder,
            BASE_FEE,
            Account,
        } = StellarSdk;

        const server = new SorobanRpc.Server(config.rpcUrl);
        const contract = new Contract(config.contractId);

        // Use a dummy account for simulation (read-only call)
        let sourcePublicKey;
        if (config.secretKey) {
            sourcePublicKey = Keypair.fromSecret(config.secretKey).publicKey();
        } else {
            // Generate a random keypair just for simulation
            sourcePublicKey = Keypair.random().publicKey();
        }

        // We need an account, but for simulation we can use a dummy one
        let account;
        try {
            account = await server.getAccount(sourcePublicKey);
        } catch {
            // If account doesn't exist, create a mock account for simulation
            account = new Account(sourcePublicKey, '0');
        }

        const tx = new TransactionBuilder(account, {
            fee: BASE_FEE,
            networkPassphrase: config.networkPassphrase,
        })
            .addOperation(contract.call('verify_hash', hashToScVal(hashToVerify)))
            .setTimeout(30)
            .build();

        const simulated = await server.simulateTransaction(tx);

        if (SorobanRpc.Api.isSimulationError(simulated)) {
            throw new Error(`Simulation error: ${simulated.error}`);
        }

        // Parse the simulation result
        const returnValue = simulated.result?.retval;

        if (returnValue && returnValue.switch().name !== 'scvVoid' &&
            returnValue.value && returnValue.value() !== undefined) {
            // Hash was found — extract fields if possible
            try {
                const record = StellarSdk.scValToNative(returnValue);
                if (record && typeof record === 'object') {
                    showResult(
                        'verify-result',
                        'success',
                        '✓ Hash Found — File Exists On-Chain',
                        `Registrar: ${record.registrar || 'N/A'}<br>Timestamp: ${record.timestamp ? new Date(Number(record.timestamp) * 1000).toUTCString() : 'N/A'}<br>Hash: ${hashToVerify}`
                    );
                } else if (record === null || record === undefined) {
                    showResult(
                        'verify-result',
                        'not-found',
                        '✗ Hash Not Found',
                        `No on-chain record found for this hash.<br>Hash: ${hashToVerify}`
                    );
                } else {
                    showResult(
                        'verify-result',
                        'success',
                        '✓ Hash Found — File Exists On-Chain',
                        `Hash: ${hashToVerify}`
                    );
                }
            } catch {
                showResult(
                    'verify-result',
                    'success',
                    '✓ Hash Found — File Exists On-Chain',
                    `Hash: ${hashToVerify}`
                );
            }
        } else {
            showResult(
                'verify-result',
                'not-found',
                '✗ Hash Not Found',
                `No on-chain record found for this hash.<br>Hash: ${hashToVerify}`
            );
        }
    } catch (err) {
        showResult('verify-result', 'error', 'Verification Failed', err.message);
    } finally {
        verifyBtn.classList.remove('loading');
        verifyBtn.disabled = false;
    }
}

// ============================================
// UI Helpers
// ============================================

function showResult(elementId, type, title, detail) {
    const el = document.getElementById(elementId);
    el.className = `result ${type}`;
    el.innerHTML = `<span class="result-label">${title}</span><span class="result-detail">${detail}</span>`;
    el.style.display = 'block';
}

function hideResult(elementId) {
    document.getElementById(elementId).style.display = 'none';
}

// ============================================
// Drag & Drop + File Input Setup
// ============================================

function setupDropzone(dropzoneId, fileInputId, onFile) {
    const dropzone = document.getElementById(dropzoneId);
    const fileInput = document.getElementById(fileInputId);

    dropzone.addEventListener('click', () => fileInput.click());

    fileInput.addEventListener('change', (e) => {
        if (e.target.files.length > 0) {
            onFile(e.target.files[0]);
        }
    });

    dropzone.addEventListener('dragover', (e) => {
        e.preventDefault();
        dropzone.classList.add('drag-over');
    });

    dropzone.addEventListener('dragleave', () => {
        dropzone.classList.remove('drag-over');
    });

    dropzone.addEventListener('drop', (e) => {
        e.preventDefault();
        dropzone.classList.remove('drag-over');
        if (e.dataTransfer.files.length > 0) {
            onFile(e.dataTransfer.files[0]);
        }
    });
}

// ============================================
// Initialization
// ============================================

document.addEventListener('DOMContentLoaded', () => {
    // Setup dropzones
    setupDropzone('store-dropzone', 'store-file-input', handleStoreFile);
    setupDropzone('verify-dropzone', 'verify-file-input', handleVerifyFile);

    // Store button
    document.getElementById('store-btn').addEventListener('click', storeHashOnChain);

    // Verify button
    document.getElementById('verify-btn').addEventListener('click', verifyHashOnChain);

    // Verify text input — enable verify button when hash is pasted
    const verifyHashInput = document.getElementById('verify-hash-input');
    verifyHashInput.addEventListener('input', () => {
        const val = verifyHashInput.value.trim();
        state.verifyHash = val.length === 64 ? val : null;
        document.getElementById('verify-btn').disabled = val.length !== 64;
    });

    // Config panel toggle
    const configPanel = document.querySelector('.config-panel');
    document.getElementById('config-toggle').addEventListener('click', () => {
        configPanel.classList.toggle('open');
    });

    // Open config panel by default if no contract ID is set
    if (!document.getElementById('contract-id').value.trim()) {
        configPanel.classList.add('open');
    }
});
