# firmware — a press before a signature

The Dabao that ships as an `eth-burner` signs anything, immediately. Its own README says
so: *"Anyone who can reach the USB port can sign anything"*. That is the right trade for a
burner wallet and the wrong one for the key that governs a vault, so this directory holds
one patch: hold every sign request until somebody presses the PROG button on the board,
and refuse after ten seconds.

`press-gate.patch` applies to [`ethereum-app`](../../dabao/ethereum-app) on branch
`devcon8-workshop` at `9a9795e`. It adds `dabao-app-eth-burner/src/press.rs`, one call in
`Burner::sign`, and a `require-press` cargo feature.

## What it does

```sh
cd ../dabao/ethereum-app          # the repo root, not the crate
git apply /path/to/cellier/firmware/press-gate.patch
```

With the feature off, the app behaves exactly as it does today — that is what the emulator
and the existing tools expect. With it on, `sign()` waits:

```
host                     device
  │  eth-sign-request  →   decode, check the address is ours
  │                        turn PC13 around, poll for a press (≤10 s)
  │                        press  → sign → eth-signature
  │  ← error 1            no press → user-rejected, "no button press within 10s"
```

The press is required *after* the request is understood and *before* anything is signed,
so a malformed request still fails on its own merits instead of after a ten-second wait,
and a press is never spent on a request that was going to be refused anyway.

## The part that deserved suspicion, and what it turned out to be

PROG is **PC13, which is also the USB SE0 drive**, and `bao1x_hal::board::dabao` warns in
both directions: `setup_usb_pins` "side-effects the boot switch reading", `setup_boot_pin`
"side-effects SE0". That reads like the button cannot be sampled while USB is up. On a
board, the opposite is true — and `services/usb-bao1x/src/main.rs:280` says why:

```rust
let (se0_port, se0_pin) = bao1x_hal::board::setup_usb_pins(&iox);
iox.set_gpio_pin_dir(se0_port, se0_pin, IoxDir::Input); // release SE0 state, allowing for enumeration
```

The USB service leaves PC13 **as an input with its pull-up on**, because releasing SE0 is
what lets the device enumerate at all. That is already exactly the configuration a button
read wants. So the gate samples the pin and configures nothing.

Driving the pad is what breaks the link. An earlier version called `setup_boot_pin` to
sample and `setup_usb_pins` to restore; the restore makes PC13 an output again, which
asserts SE0 and **dropped the board off the bus mid-request** — no HID, no serial, no
enumeration at all until it was replugged. Observed, not theorised. One sample and no
configuration is both simpler and the only thing that survives.

`src/press.rs` names the port and pin as its own constants rather than importing the board
helpers, so that nothing in the file can be mistaken for pin configuration.

## Build

**Built.** The images in [`out/`](out) were produced from this patch on 2026-12-16, with
Rust 1.100.1 and the Xous toolchain already present on this machine (the
`riscv32imac-unknown-xous-elf` target resolves even though `rustup target list` does not
show it, which is worth knowing before concluding it is missing). The `SVD_PATH` copy fix
was **not** needed.

```sh
cd ../dabao/ethereum-app/dabao-app-eth-burner
cargo build --release --target riscv32imac-unknown-xous-elf \
    --features board-dabao,bao1x,require-press

cd ../../xous-core
cargo xtask dabao \
    ../ethereum-app/dabao-app-eth-burner/target/riscv32imac-unknown-xous-elf/release/eth-burner \
    --feature usb-bao1x/generic-hid
```

The app path comes before the flags; xtask is particular about that.

`./build.sh device` builds the same crate **without** `require-press`, which is the stock
burner with no gate on it. The feature has to be named explicitly, which is why the command
above is spelled out rather than deferring to that script.

Three things the patch had to work out, none of them obvious from the error messages:

- **The pin read has to go through the HAL server, not the hardware.** The first version
  mapped the IOX block the way a driver does, with `Iox::new(HW_IOX_BASE as *mut u32)` —
  which is a *physical* address. In an app that is an unmapped dereference: the process
  faults and is killed, while the USB interface stays enumerated because the USB service is
  a different process. The board then answers nothing at all, including `get-version`, and
  looks wedged rather than crashed. `bao1x-hal-service` has claimed that page anyway, and
  it exposes `ConfigureIox` / `GetGpioBank` over IPC; `bao1x_api::iox::IoxHal` is the
  client. That is both the correct way and the only one that works.
- **Do not restore the pad after reading it.** See above: the restore is what asserts SE0.


- `bao1x-api` needs its `std` feature for the IPC client, expressed in the `require-press`
  feature rather than on the dependency line, since `dep/feature` syntax is only legal in a
  `[features]` table.

Going through the HAL server also means the patch needs **no** `bao1x-hal` dependency and
no `utralib/std`. An intermediate version pulled both in — `bao1x-hal` needs its own
`board-dabao` flag or two dozen `utra::` imports fail to resolve, and its CSR wrappers are
built on `AtomicCsr`, which only exists when utralib is compiled with `std`. Worth knowing
if you ever do want the hardware path, and worth not needing.

`--feature usb-bao1x/generic-hid` is not optional: without it the board comes up as the
updater, exposing a mass-storage vdisk and **no HID interface at all**, which is how the
board was found on this machine — vendor `0x1d50`, product `0x6196`, `/Volumes/BAOCHIP`
mounted, nothing to talk to. The signing image is product `0x6197`.

## Flash

Not done here, by instruction. Three images are in `out/`:

| File | What | sha256 |
|---|---|---|
| `loader.uf2` | bootloader | `c6a90787…81bd` |
| `xous.uf2` | kernel and services, built with `usb-bao1x/generic-hid` | `4f589d22…902d` |
| `apps.uf2` | the burner itself, with the press gate | `8030f977…2b3f` |

xous-core's own instruction is to **copy all three the first time**, so loader, kernel and
apps are at one revision; after that, `apps.uf2` alone is enough as long as the other two
have not changed. Here the kernel is new as well, because `generic-hid` is a kernel-side
feature, so this is a three-file update.

1. Hold PROG while plugging the board in; `BAOCHIP` mounts.
2. Drag `loader.uf2`, `xous.uf2` and `apps.uf2` onto it.
3. **Eject the drive properly**, or `sync`, before letting it boot. The Baochip README is
   explicit about this, and a half-written image is the one failure here that is tedious to
   recover from.
4. **Type `boot` on the serial console.** See below — on this board the bootloader waits
   rather than booting, so a freshly flashed image looks exactly like a failed flash.
5. Check it came up as a signer rather than the updater:
   `tools/eth_client.py --hid get-version`. The signing image is product `0x6197`; if it is
   still `0x6196` with a mass-storage volume, it is in the updater.
5. Then, from this repo: `./scripts/dabao-check.sh` — it deploys a vault whose Dabao is
   whatever address the board reports, has the board sign that vault's `SetPolicy` digest,
   and sends it. If `setPolicy` goes through, the chain's own ecrecover matched the device.

### `bootwait` is on, so the board stops in the bootloader

After flashing, this board came up as product `0x6196` with `BAOCHIP` mounted and **no HID
interface** — which reads exactly like a flash that did not take. It was not: the image was
fine and signed (`audit` reports `Next stage: key 3/3 (dev ) -> 60060000`, and developer
mode is on). The bootloader was simply waiting.

```sh
screen /dev/cu.usbmodem<serial>1      # the CDC console the bootloader exposes
audit                                  # board, keys, partitions — all fine
bootwait check                         # => "bootwait is Enable"   ← this is the reason
boot                                   # boots Xous; HID appears as 0x6197 'Dabao HID'
```

The console, the `BAOCHIP` volume and the mass-storage interface all disappear the moment
it boots, because the kernel takes USB over — so their absence is the sign that it worked.

`bootwait disable` makes it boot on its own at power-up. It is worth knowing which state
the board is in before changing it: with `bootwait` enabled, every power cycle needs a
`boot` typed at the console.

**This image will not sign without a press.** If a request seems to hang for ten seconds
and then comes back `user-rejected`, that is the gate working, not a fault.

Never run `lockdown`, `paranoid enable`, `require-pq` or `self_destruct` on this board, and
do not touch the developer-mode settings: several of those are one-way.
