# firmware — a press before a signature

The Dabao that ships as an `eth-burner` signs anything, immediately. Its own README says
so: *"Anyone who can reach the USB port can sign anything"*. That is the right trade for a
burner wallet and the wrong one for the key that governs a vault.

Two builds live here, from one patch:

| | What | State |
|---|---|---|
| [`out-stock/`](out-stock) | the burner as it is: signs without any confirmation | **Works on device.** Tested: boots, enumerates as `0x6197 'Dabao HID'`, answers `get-version` and `get-address`, signs. |
| [`out-jumper/`](out-jumper) | signs only after a pad is bridged to ground, within 10 s | **Built, not yet tested on device.** |

`press-gate.patch` applies to [`ethereum-app`](../../dabao/ethereum-app) on branch
`devcon8-workshop` at `9a9795e`, adding `dabao-app-eth-burner/src/press.rs`, one call in
`Burner::sign`, and a `require-press` cargo feature. `out-stock` is the same tree built
without that feature.

## The press pad: **PD0**, bridged to **GND**

Wire a momentary button, or just a wire, between the pad marked **`PD0`** and any **`GND`**
pad. Press = the two shorted. The pad is configured as an input with its internal pull-up
on, so it idles high and reads low while bridged; nothing in the firmware ever drives it.

> **Check this against your board's silkscreen before you solder.** `PD0` was chosen
> because nothing in xous-core touches port D pin 0 — PC13 is SE0, PB11–PB14 are the I²C
> and console pins, PF5 is boot1's test pin, PD13/PD14 are the baremetal debug UART. Whether
> `PD0` is actually broken out on your dabao is a question about the board, which the source
> tree cannot answer. If it is not, rebuild with another pad:
>
> ```sh
> CELLIER_PRESS_PORT=PB CELLIER_PRESS_PIN=5 cargo build --release \
>     --target riscv32imac-unknown-xous-elf --features board-dabao,bao1x,require-press
> ```
>
> Both are read at build time and default to `PD` / `0`. A build that cannot parse them
> refuses to sign rather than falling back to no gate — a gate that silently disappears is
> worse than no gate, because it looks like one.

### PROG cannot be the button

This was the original plan and it is impossible, for a reason no firmware can route
around: **PROG is PC13, which is the USB SE0 line.** Measured on the board, not deduced —
with PROG held there is no HID interface, no serial console and no enumeration at all, and
`hid.open()` fails before a request is even sent. The press and the USB disconnect are the
same wire.

Driving that pad is equally fatal in the other direction. An earlier version of this patch
sampled with `setup_boot_pin` and restored with `setup_usb_pins`; the restore makes PC13 an
output, which asserts SE0 and dropped the board off the bus mid-request, not to return
until it was replugged. The gate now refuses to build against PC13 at all.

## What it does

With `require-press` off, `sign()` behaves exactly as the stock burner does — which is what
the emulator and the existing tools expect. With it on:

```
host                     device
  │  eth-sign-request  →   decode, check the address is ours
  │                        poll the press pad (≤10 s)
  │                        grounded → sign → eth-signature
  │  ← error 1            nothing   → user-rejected, "no button press within 10s"
```

The press is required *after* the request is understood and *before* anything is signed, so
a malformed request still fails on its own merits instead of after a ten-second wait, and a
press is never spent on a request that was going to be refused anyway.

The timeout is proven on hardware even though the pad is not: on the PC13 build, which can
never see a press, a sign request came back `error 1 (user-rejected): no button press
within 10s` after exactly ten seconds with the USB link intact. The loop, the IPC pin read
and the refusal path all work; only the pad has never been grounded.

## Everything goes through the HAL server

A first version mapped the IOX block itself, as a driver would, with
`Iox::new(HW_IOX_BASE as *mut u32)` — a *physical* address. In an app that is an unmapped
dereference: the process faults and is killed, while the USB interface stays enumerated
because the USB service is a different process. The board then answers nothing at all,
including `get-version`, and looks wedged rather than crashed.

`bao1x-hal-service` owns that page anyway and exposes `ConfigureIox` / `GetGpioBank` over
IPC; `bao1x_api::iox::IoxHal` is its client. Going through it also means the patch needs no
`bao1x-hal` dependency and no `utralib/std` — an intermediate version pulled both in, since
`bao1x-hal` needs its own `board-dabao` flag or two dozen `utra::` imports fail to resolve,
and its CSR wrappers are built on `AtomicCsr`, which only exists when utralib is compiled
with `std`. Worth knowing if you ever want the hardware path, and worth not needing.

## Build

Both sets were built with Rust 1.100.1 and the Xous toolchain already present on this
machine. The `riscv32imac-unknown-xous-elf` target resolves even though `rustup target
list` does not show it, which is worth knowing before concluding it is missing, and the
`SVD_PATH` copy fix was **not** needed.

```sh
cd ../dabao/ethereum-app          # the repo root, not the crate
git apply /path/to/cellier/firmware/press-gate.patch
cd dabao-app-eth-burner

# out-jumper
cargo build --release --target riscv32imac-unknown-xous-elf \
    --features board-dabao,bao1x,require-press
# out-stock
cargo build --release --target riscv32imac-unknown-xous-elf \
    --features board-dabao,bao1x

cd ../../xous-core
cargo xtask dabao \
    ../ethereum-app/dabao-app-eth-burner/target/riscv32imac-unknown-xous-elf/release/eth-burner \
    --feature usb-bao1x/generic-hid
```

The app path comes before the flags; xtask is particular about that. `--feature
usb-bao1x/generic-hid` is not optional: without it the board comes up as the updater,
exposing a mass-storage vdisk and **no HID interface at all**. The signing image is product
`0x6197`; the updater is `0x6196`.

`./build.sh device` builds the same crate without `require-press` — that is `out-stock`, and
it is why the commands above are spelled out rather than deferring to that script.

| File | sha256 |
|---|---|
| `out-jumper/loader.uf2` | `c6a90787…81bd` |
| `out-jumper/xous.uf2` | `d7e380a1…7aea` |
| `out-jumper/apps.uf2` | `7c70394b…01ce` |
| `out-stock/loader.uf2` | `c6a90787…81bd` |
| `out-stock/xous.uf2` | `29be1004…4b98` |
| `out-stock/apps.uf2` | `8add72f1…4c04b` |

The loaders are identical; only the kernel and the app differ.

## Flash

1. Hold PROG while plugging the board in; `BAOCHIP` mounts.
2. Drag `loader.uf2`, `xous.uf2` and `apps.uf2` from **one** of the two directories onto it.
   xous-core's instruction is to copy all three the first time, so loader, kernel and apps
   are at one revision; after that `apps.uf2` alone is enough if the other two have not
   changed.
3. **Eject the drive properly**, or `sync`, before letting it boot. A half-written image is
   the one failure here that is tedious to recover from.
4. **Type `boot` on the serial console** if it does not start on its own — see below.
5. Check it came up as a signer: `tools/eth_client.py --hid get-version`.
6. Then, from this repo: `./scripts/dabao-check.sh` — it deploys a vault whose Dabao is
   whatever address the board reports, has the board sign that vault's `SetPolicy` digest,
   and sends it. If `setPolicy` goes through, the chain's own ecrecover matched the device.

### `bootwait` can leave the board in the bootloader

After one flash this board came up as product `0x6196` with `BAOCHIP` mounted and **no HID
interface** — which reads exactly like a flash that did not take. It was not: the image was
fine and signed (`audit` reported `Next stage: key 3/3 (dev ) -> 60060000`, developer mode
on). The bootloader was waiting.

```sh
screen /dev/cu.usbmodem<serial>1      # the CDC console the bootloader exposes
audit                                  # board, keys, partitions
bootwait check                         # => "bootwait is Enable"   ← the reason
boot                                   # boots Xous; HID appears as 0x6197 'Dabao HID'
```

The console, the `BAOCHIP` volume and the mass-storage interface all disappear the moment
it boots, because the kernel takes USB over — so their absence is the sign that it worked.
`bootwait disable` makes it boot on its own at power-up.

Never run `lockdown`, `paranoid enable`, `require-pq` or `self_destruct` on this board, and
do not touch the developer-mode settings: several of those are one-way.
