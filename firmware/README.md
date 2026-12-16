# firmware — a press before a signature

The Dabao that ships as an `eth-burner` signs anything, immediately. Its own README says
so: *"Anyone who can reach the USB port can sign anything"*. That is the right trade for a
burner wallet and the wrong one for the key that governs a vault, so this directory holds
one patch: hold every sign request until somebody presses the PROG button on the board,
and refuse after ten seconds.

`press-gate.patch` applies to [`dabao-app-eth-burner`](../../dabao/ethereum-app) on branch
`devcon8-workshop` at `9a9795e`. It adds `src/press.rs`, one call in `Burner::sign`, and a
`require-press` cargo feature. Nothing in `../dabao` is modified by this repository.

## What it does

```sh
cd ../dabao/ethereum-app/dabao-app-eth-burner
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

## The part that deserves suspicion

PROG is **PC13, which is also the USB SE0 drive**. `bao1x_hal::board::dabao` says it in as
many words: `setup_usb_pins` "side-effects the boot switch reading", `setup_boot_pin`
"side-effects SE0". Reading the button means turning that pad into an input with its
pull-up on, sampling it, and turning it back — with a live USB interface on the other side.

Everything about that sequence lives in one function for exactly this reason. The pad is
restored on every path out, including the timeout, and it is sampled every 50 ms rather
than spun on.

What is known, from the hardware notes: pressing PROG while the burner runs does not break
USB. What is **not** known, and cannot be known without a board running this image:
whether flipping the pad's direction mid-session has the same property. If a press ever
drops the USB link, `POLL_MS` in `src/press.rs` is the first thing to raise and that
function is the only place to look.

There is also no userspace GPIO path in `xous-core` on this branch — `setup_boot_pin` is
called from the bootloader and `baremetal`, and the `bao1x-hal-service` client exposes ADC,
clocks and the RTC but no pin read. The patch therefore maps the IOX block directly from
the app through `bao1x_hal::iox::Iox`, which is what the services do. On a kernel that
refuses an app that mapping, this needs to move behind a service call instead.

## Build

The toolchain this needs is not installed on the machine this was written on, so **the
device image has not been built and `out/` is empty.** Two things were checked:

- the patch applies cleanly to a pristine copy of the crate (`patch -p1 --dry-run`), and
- with the patch applied, the **host** build compiles and is warning-free apart from one
  pre-existing unused dependency.

The device build needs xous-core's own toolchain:

```sh
cd ../dabao/xous-core
cargo xtask install-toolkit          # installs the riscv32imac-unknown-xous-elf target

cd ../ethereum-app/dabao-app-eth-burner
cargo build --release --target riscv32imac-unknown-xous-elf \
    --features board-dabao,bao1x,require-press

cd ../../xous-core
cargo xtask dabao \
    ../ethereum-app/dabao-app-eth-burner/target/riscv32imac-unknown-xous-elf/release/eth-burner \
    --feature usb-bao1x/generic-hid
```

The app path comes before the flags; xtask is particular about that. On Rust 1.100 the
`SVD_PATH` copy fix in `../dabao`'s notes is needed, or the build fails resolving the SVDs.

`--feature usb-bao1x/generic-hid` is not optional: without it the board comes up as the
updater, exposing a mass-storage vdisk and **no HID interface at all**, which is how the
board was found on this machine — vendor `0x1d50`, product `0x6196`, `/Volumes/BAOCHIP`
mounted, nothing to talk to. The signing image is product `0x6197`.

## Flash

Not done here, by instruction. The UF2 goes on the `BAOCHIP` drive:

1. `cargo xtask dabao …` writes a UF2 under `xous-core/target/`.
2. Hold PROG while plugging the board in; `BAOCHIP` mounts.
3. Copy the UF2 onto it. The board reboots into the new image.
4. Check it came up as a signer: `tools/eth_client.py --hid get-version`.
5. Then, from this repo: `./scripts/dabao-check.sh` — it deploys a vault whose Dabao is
   whatever address the board reports, has the board sign that vault's `SetPolicy` digest,
   and sends it. If `setPolicy` goes through, the chain's own ecrecover matched the device.

Never run `lockdown`, `paranoid enable`, `require-pq` or `self_destruct` on this board, and
do not touch the developer-mode settings: several of those are one-way.
