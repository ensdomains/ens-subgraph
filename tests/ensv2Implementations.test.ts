// Behaviour that depends on which registry implementation a proxy runs, and
// the event order of contracts-v2 v2.0.2.
import { Address, BigInt, Bytes } from "@graphprotocol/graph-ts";
import {
  afterEach,
  assert,
  clearStore,
  dataSourceMock,
  test,
} from "matchstick-as/assembly/index";
import { handleProxyDeployed } from "../src/ensv2Discovery";
import {
  handleLabelRegistered,
  handleLabelUnregistered,
  handleResolverUpdated,
  handleSubregistryUpdated,
  handleTokenRegenerated,
  handleTokenResource,
  handleTransferSingle,
} from "../src/ensv2Registry";
import { nameSlotId, pathNamehash, tokenEntityId } from "../src/ensv2Utils";
import {
  createLabelRegisteredEvent,
  createLabelUnregisteredEvent,
  createProxyDeployedEvent,
  createResolverUpdatedEvent,
  createSubregistryUpdatedEvent,
  createTokenRegeneratedEvent,
  createTokenResourceEvent,
  createTransferSingleEvent,
  OWNER,
  slotToken,
} from "./ensv2TestEvents";

const SEPOLIA_ROOT = "0x256e2630f8d137066320be9c5cd8fa9766e428f0";
const SEPOLIA_ETH = "0x8883ad83d864b980e4e59616064435a3e4e13da0";
const MAINNET_ROOT = "0x2553c09be6447beffdb86fa622ad41fb8f77a91e";
const MAINNET_ETH = "0xf60aba43e1f7f3dab1186ff03b561401c9df85e2";
const RESOLVER = "0x999999999999999999999999999999999999999e";
const CHILD = "0xd2d2d2d2d2d2d2d2d2d2d2d2d2d2d2d2d2d2d2d2";
const ZERO = "0x0000000000000000000000000000000000000000";

afterEach(() => {
  clearStore();
  dataSourceMock.setNetwork("sepolia");
});

function slotIdFor(registry: string, n: i32): string {
  return nameSlotId(Address.fromString(registry), slotToken(n)).toHexString();
}

// Registers a name with a resolver and a subregistry, unregisters it, and
// checks whether the slot still holds them.
function checkUnregister(registry: string, clears: boolean): void {
  let hash = Bytes.fromI32(700);
  handleLabelRegistered(createLabelRegisteredEvent(registry, slotToken(1), hash, "x"));
  handleSubregistryUpdated(createSubregistryUpdatedEvent(registry, slotToken(1), CHILD));
  handleResolverUpdated(createResolverUpdatedEvent(registry, slotToken(1), RESOLVER));
  handleLabelUnregistered(createLabelUnregisteredEvent(registry, slotToken(1)));
  let id = slotIdFor(registry, 1);
  assert.fieldEquals("ENSv2NameSlot", id, "status", "AVAILABLE");
  assert.fieldEquals("ENSv2NameSlot", id, "resolverAddress", clears ? "null" : RESOLVER);
  assert.fieldEquals("ENSv2NameSlot", id, "resolver", clears ? "null" : RESOLVER);
  assert.fieldEquals("ENSv2NameSlot", id, "subregistryAddress", clears ? "null" : CHILD);
  assert.fieldEquals("ENSv2NameSlot", id, "subregistry", clears ? "null" : CHILD);
}

function checkImplementation(network: string, implementation: string, clears: boolean): void {
  clearStore();
  dataSourceMock.setNetwork(network);
  const PROXY = "0xd1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1";
  handleProxyDeployed(createProxyDeployedEvent(PROXY, implementation));
  checkUnregister(PROXY, clears);
}

test("unregister clears the slot on implementations with contracts-v2 #501, and on ones not listed yet", () => {
  checkImplementation("mainnet", "0x3269b830b61b3186dc6d2f57cab118e2fbc3e2df", true);
  checkImplementation("mainnet", "0x86013382f943c6214e1433d1e64936f4000925cb", true);
  checkImplementation("mainnet", "0x1234567890123456789012345678901234567890", true);
  checkImplementation("sepolia", "0xfbf40d9eb1938c88609144c0307343a0ff42d1f1", true);
  checkImplementation("sepolia", "0x5e3f47539c2f3792a8ebf71e420f957ddf07f5dc", true);
  checkImplementation("sepolia", "0x0822d199699f0a9d378617817a1439663234a126", true);
});

test("unregister leaves the slot alone on implementations from before contracts-v2 #501", () => {
  checkImplementation("mainnet", "0xc927bcaa77cd7be283518760896be0cf3cfbe08d", false);
  checkImplementation("mainnet", "0xfaa23592aca10a6d8875b18ea86954e8eb6d8d72", false);
  checkImplementation("mainnet", "0x43d937f91ec7597c096a1e2e6b7cbd2ddcaeb23d", false);
  checkImplementation("mainnet", "0x664814f5bd5e6e617742029fa781bbee6c230dc0", false);
  checkImplementation("mainnet", "0x75ff9adbcfce2469b097ac68f6ae650eae1351bb", false);
  checkImplementation("mainnet", "0xe86a4ef4d7a210aaa1d6a9594fc7add7cd2cf888", false);
  checkImplementation("sepolia", "0x9bd8a88719068d09ecee662f36c0e3856708366a", false);
  checkImplementation("sepolia", "0xbe768b63e5fbbfbb0ae97e9064e0002df8001880", false);
  checkImplementation("sepolia", "0xa80338aaa8d23831cea25e858d1774534abb0263", false);
});

test("the RootRegistry and ETHRegistry clear on Sepolia's deployment and not on mainnet's", () => {
  dataSourceMock.setNetwork("sepolia");
  checkUnregister(SEPOLIA_ROOT, true);
  clearStore();
  checkUnregister(SEPOLIA_ETH, true);
  clearStore();
  dataSourceMock.setNetwork("mainnet");
  checkUnregister(MAINNET_ROOT, false);
  clearStore();
  checkUnregister(MAINNET_ETH, false);
});

test("a registry that no factory deployed keeps its slots as they are", () => {
  dataSourceMock.setNetwork("mainnet");
  checkUnregister("0xd3d3d3d3d3d3d3d3d3d3d3d3d3d3d3d3d3d3d3d3", false);
});

// contracts-v2 #505: LabelRegistered, SubregistryUpdated, ResolverUpdated,
// TokenResource, (roles,) mint. The receiver of the mint can change the
// token's roles in its callback, which regenerates the token in the same
// transaction: burn, TokenRegenerated, mint.
test("a registration in the v2.0.2 event order, regenerated in the mint callback, ends with one live token", () => {
  dataSourceMock.setNetwork("sepolia");
  const PARENT = "0xd1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1";
  let baseHash = Bytes.fromI32(709);
  handleLabelRegistered(createLabelRegisteredEvent(SEPOLIA_ROOT, slotToken(1), baseHash, "base"));
  handleSubregistryUpdated(createSubregistryUpdatedEvent(SEPOLIA_ROOT, slotToken(1), PARENT));

  let hash = Bytes.fromI32(710);
  let oldToken = slotToken(1);
  let newToken = slotToken(1).plus(BigInt.fromI32(1));
  let resource = slotToken(1).plus(BigInt.fromI32(7));

  handleLabelRegistered(createLabelRegisteredEvent(PARENT, oldToken, hash, "x"));
  handleSubregistryUpdated(createSubregistryUpdatedEvent(PARENT, oldToken, CHILD));
  handleResolverUpdated(createResolverUpdatedEvent(PARENT, oldToken, RESOLVER));
  handleTokenResource(createTokenResourceEvent(PARENT, oldToken, resource));
  handleTransferSingle(createTransferSingleEvent(PARENT, oldToken, ZERO, OWNER));
  handleTransferSingle(createTransferSingleEvent(PARENT, oldToken, OWNER, ZERO));
  handleTokenRegenerated(createTokenRegeneratedEvent(PARENT, oldToken, newToken));
  handleTransferSingle(createTransferSingleEvent(PARENT, newToken, ZERO, OWNER));

  let id = slotIdFor(PARENT, 1);
  let owner = OWNER.toLowerCase();
  assert.fieldEquals("ENSv2NameSlot", id, "status", "REGISTERED");
  assert.fieldEquals("ENSv2NameSlot", id, "owner", owner);
  assert.fieldEquals("ENSv2NameSlot", id, "resolverAddress", RESOLVER);
  assert.fieldEquals("ENSv2NameSlot", id, "subregistryAddress", CHILD);

  let registryId = Address.fromString(PARENT);
  assert.fieldEquals("ENSv2Token", tokenEntityId(registryId, oldToken).toHexString(), "active", "false");
  assert.fieldEquals("ENSv2Token", tokenEntityId(registryId, newToken).toHexString(), "active", "true");
  assert.fieldEquals("ENSv2Token", tokenEntityId(registryId, newToken).toHexString(), "owner", owner);
  let base = pathNamehash(
    Bytes.fromHexString("0x0000000000000000000000000000000000000000000000000000000000000000"),
    baseHash
  );
  let node = pathNamehash(base, hash).toHexString();
  assert.fieldEquals("Domain", node, "owner", owner);
  assert.fieldEquals("Domain", node, "resolver", RESOLVER + "-" + node);

  // The names below follow the subregistry set before the mint.
  handleLabelRegistered(createLabelRegisteredEvent(CHILD, slotToken(1), Bytes.fromI32(711), "y"));
  assert.fieldEquals(
    "Domain",
    pathNamehash(Bytes.fromHexString(node), Bytes.fromI32(711)).toHexString(),
    "name",
    "y.x.base"
  );
});
