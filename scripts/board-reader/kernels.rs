//! The loops that take nearly all the time of the screenshot reader, for WebAssembly with SIMD.
//!
//! `src/shared/screenshot/simd.ts` calls them and says where everything lies in memory. Each one does
//! what a loop in `network.ts`, `image.ts` or `find-board.ts` does, which computers without SIMD still
//! use, so change them together. Those for pictures take the same steps with the same precision and
//! come to exactly the same numbers, so that a screenshot never opens another board. Those for the
//! networks round a little differently.
//!
//! Loops may read and write up to 15 values beyond the end of an array. `simd.ts` leaves room there.
//! `build-kernels.ts` compiles this file.
#![no_std]
#![allow(clippy::missing_safety_doc, clippy::too_many_arguments)]

use core::arch::wasm32::*;

#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! {
    unreachable()
}

type In = *const f32;
type Out = *mut f32;

#[inline(always)]
unsafe fn load(at: In) -> v128 {
    v128_load(at as *const v128)
}
#[inline(always)]
unsafe fn store(at: Out, value: v128) {
    v128_store(at as *mut v128, value)
}
#[inline(always)]
unsafe fn splat(at: In) -> v128 {
    v128_load32_splat(at as *const u32)
}
#[inline(always)]
fn add4(a: v128, b: v128, c: v128, d: v128) -> v128 {
    f32x4_add(f32x4_add(a, b), f32x4_add(c, d))
}
#[inline(always)]
fn add_lanes(sums: v128) -> f32 {
    let halves = f32x4_add(sums, i32x4_shuffle::<2, 3, 0, 1>(sums, sums));
    f32x4_extract_lane::<0>(halves) + f32x4_extract_lane::<1>(halves)
}

// The networks

/// Mixes all channels of each pixel. Goes through 8 pixels and 4 outputs at a time, so that all sums
/// stay in registers, and adds up 4 inputs before it rounds them into a sum. `weights` has 4 outputs
/// for every input, then the next 4 outputs. `block` has room for 8 pixels of all inputs.
#[no_mangle]
pub unsafe extern "C" fn mix(
    input: In,
    output: Out,
    weights: In,
    bias: In,
    block: Out,
    inputs: usize,
    outputs: usize,
    pixels: usize,
) {
    for pixel in (0..pixels).step_by(8) {
        for i in 0..inputs {
            let from = input.add(i * pixels + pixel);
            store(block.add(i * 8), load(from));
            store(block.add(i * 8 + 4), load(from.add(4)));
        }
        for four in (0..outputs).step_by(4) {
            let mut sums = [[f32x4_splat(0.0); 2]; 4];
            for (o, sum) in sums.iter_mut().enumerate() {
                *sum = [splat(bias.add(four + o)); 2];
            }
            for i in (0..inputs).step_by(4) {
                let x = block.add(i * 8) as In;
                let w = weights.add((four * inputs) + i * 4);
                for (o, sum) in sums.iter_mut().enumerate() {
                    let (a, b) = (splat(w.add(o)), splat(w.add(4 + o)));
                    let (c, d) = (splat(w.add(8 + o)), splat(w.add(12 + o)));
                    for (half, value) in sum.iter_mut().enumerate() {
                        let x = x.add(half * 4);
                        let more = add4(
                            f32x4_mul(load(x), a),
                            f32x4_mul(load(x.add(8)), b),
                            f32x4_mul(load(x.add(16)), c),
                            f32x4_mul(load(x.add(24)), d),
                        );
                        *value = f32x4_add(*value, more);
                    }
                }
            }
            for (o, sum) in sums.iter().enumerate() {
                let to = output.add((four + o) * pixels + pixel);
                store(to, sum[0]);
                store(to.add(4), sum[1]);
            }
        }
    }
}

/// Slides filters of 3 × 3 over a square input `side` pixels wide, zero beyond its edges, and turns
/// everything below zero into zero. With `alone`, each channel has its own filter. `framed` has room
/// for one channel with a frame of zeros.
#[no_mangle]
pub unsafe extern "C" fn filter(
    input: In,
    output: Out,
    weights: In,
    bias: In,
    framed: Out,
    inputs: usize,
    outputs: usize,
    side: usize,
    stride: usize,
    alone: bool,
) {
    let across = side / stride;
    let plane = across * across;
    let wide = side + 2;
    for o in 0..outputs {
        for at in (0..plane).step_by(4) {
            store(output.add(o * plane + at), splat(bias.add(o)));
        }
    }
    core::ptr::write_bytes(framed, 0, wide * wide + 16);
    for i in 0..inputs {
        for y in 0..side {
            let to = framed.add((y + 1) * wide + 1);
            core::ptr::copy_nonoverlapping(input.add((i * side + y) * side), to, side);
        }
        let (first, last) = if alone { (i, i + 1) } else { (0, outputs) };
        for o in first..last {
            let weights = weights.add(if alone { i } else { o * inputs + i } * 9);
            let to = output.add(o * plane);
            if stride == 1 {
                slide::<1>(framed, wide, weights, to, across);
            } else {
                slide::<2>(framed, wide, weights, to, across);
            }
        }
    }
    relu(output, outputs * plane);
}

#[inline(always)]
unsafe fn slide<const STRIDE: usize>(framed: In, wide: usize, weights: In, to: Out, across: usize) {
    let mut w = [f32x4_splat(0.0); 9];
    for (i, weight) in w.iter_mut().enumerate() {
        *weight = splat(weights.add(i));
    }
    for y in 0..across {
        for x in (0..across).step_by(4) {
            let from = framed.add(y * STRIDE * wide + x * STRIDE);
            // One pixel of the filter, for four places at once.
            let part = |i: usize| {
                let at = from.add(i / 3 * wide + i % 3);
                let values = if STRIDE == 1 {
                    load(at)
                } else {
                    i32x4_shuffle::<0, 2, 4, 6>(load(at), load(at.add(4)))
                };
                f32x4_mul(values, w[i])
            };
            let most = f32x4_add(
                add4(part(0), part(1), part(2), part(3)),
                add4(part(4), part(5), part(6), part(7)),
            );
            let to = to.add(y * across + x);
            store(to, f32x4_add(load(to), f32x4_add(most, part(8))));
        }
    }
}

/// Turns everything below zero into zero.
#[no_mangle]
pub unsafe extern "C" fn relu(values: Out, length: usize) {
    for at in (0..length).step_by(4) {
        store(
            values.add(at),
            f32x4_pmax(f32x4_splat(0.0), load(values.add(at))),
        );
    }
}

#[no_mangle]
pub unsafe extern "C" fn add(values: Out, more: In, length: usize) {
    for at in (0..length).step_by(4) {
        store(
            values.add(at),
            f32x4_add(load(values.add(at)), load(more.add(at))),
        );
    }
}

/// How well what each square asks for goes with what every other one offers: 64 values a square.
#[no_mangle]
pub unsafe extern "C" fn compare(asked: In, offered: In, near: Out, key: usize) {
    core::ptr::write_bytes(near, 0, 64 * 64);
    for at in 0..key {
        for square in 0..64 {
            let one = splat(asked.add(at * 64 + square));
            for other in (0..64).step_by(4) {
                let to = near.add(square * 64 + other);
                let more = f32x4_mul(one, load(offered.add(at * 64 + other)));
                store(to, f32x4_add(load(to), more));
            }
        }
    }
}

/// What each square hears from all others, each as loud as it is near.
#[no_mangle]
pub unsafe extern "C" fn tell(near: In, told: In, heard: Out, key: usize) {
    for at in 0..key {
        for square in 0..64 {
            let mut sum = f32x4_splat(0.0);
            for other in (0..64).step_by(8) {
                let loud = near.add(square * 64 + other);
                let told = told.add(at * 64 + other);
                let one = f32x4_mul(load(loud), load(told));
                let two = f32x4_mul(load(loud.add(4)), load(told.add(4)));
                sum = f32x4_add(sum, f32x4_add(one, two));
            }
            *heard.add(at * 64 + square) = add_lanes(sum);
        }
    }
}

// Pictures

/// Which old pixels each of two new ones covers: the first and the last in part, and all those between
/// them in full, so that they weigh the same and can be added up as whole numbers.
#[repr(C)]
pub struct Covered {
    first: [u32; 2],
    between: [u32; 2],
    last: [u32; 2],
    unused: [u32; 2],
    first_weights: v128,
    between_weights: v128,
    last_weights: v128,
}

/// One pixel as whole numbers of 32 bits: red, green, blue and alpha.
#[inline(always)]
unsafe fn open(pixel: *const u32) -> v128 {
    let zero = u8x16_splat(0);
    i8x16_shuffle::<0, 16, 16, 16, 1, 16, 16, 16, 2, 16, 16, 16, 3, 16, 16, 16>(
        v128_load32_zero(pixel),
        zero,
    )
}

/// Adds up red, green, blue and alpha of some pixels.
#[inline(always)]
unsafe fn sum_pixels(mut pixels: *const u32, mut count: usize) -> v128 {
    /// Puts each color of the first 0 to 4 pixels together, and zeros in place of the others.
    static COLORS: [[u8; 16]; 5] = {
        let mut places = [[255; 16]; 5];
        let mut at = 0;
        while at < 5 * 16 {
            let (count, color, pixel) = (at / 16, at % 16 / 4, at % 4);
            if pixel < count {
                places[count][at % 16] = (pixel * 4 + color) as u8;
            }
            at += 1;
        }
        places
    };
    let sum_four = |pixels: *const u32, count: usize| {
        let places = v128_load(COLORS[count].as_ptr() as *const v128);
        let colors = u8x16_swizzle(v128_load(pixels as *const v128), places);
        u32x4_extadd_pairwise_u16x8(u16x8_extadd_pairwise_u8x16(colors))
    };
    let mut sum = u32x4_splat(0);
    while count > 4 {
        sum = u32x4_add(sum, sum_four(pixels, 4));
        pixels = pixels.add(4);
        count -= 4;
    }
    u32x4_add(sum, sum_four(pixels, count))
}

/// Scales one row of a picture: a plane each for red, green and blue, an even `width` apart. Two new
/// pixels at a time.
#[no_mangle]
pub unsafe extern "C" fn scale_row(
    pixels: *const u32,
    covered: *const Covered,
    width: usize,
    line: Out,
) {
    for pair in 0..width / 2 {
        let covered = &*covered.add(pair);
        let [first, between, last] = [covered.first, covered.between, covered.last];
        let edge = |at: u32| open(pixels.add(at as usize));
        let inside = |i: usize| sum_pixels(pixels.add(first[i] as usize + 1), between[i] as usize);
        let parts = [
            (first.map(edge), covered.first_weights),
            ([inside(0), inside(1)], covered.between_weights),
            (last.map(edge), covered.last_weights),
        ];
        let sum = |values: [v128; 3]| {
            f32x4_demote_f64x2_zero(f64x2_add(f64x2_add(values[0], values[1]), values[2]))
        };
        let one = sum(parts.map(|([one, _], weights)| {
            f64x2_mul(
                f64x2_convert_low_i32x4(one),
                i64x2_shuffle::<0, 0>(weights, weights),
            )
        }));
        let two = sum(parts.map(|([_, two], weights)| {
            f64x2_mul(
                f64x2_convert_low_i32x4(two),
                i64x2_shuffle::<1, 1>(weights, weights),
            )
        }));
        let blue = sum(parts.map(|([one, two], weights)| {
            let blue = i32x4_shuffle::<2, 6, 2, 6>(one, two);
            f64x2_mul(f64x2_convert_low_i32x4(blue), weights)
        }));
        let red_green = i32x4_shuffle::<0, 4, 1, 5>(one, two);
        let to = line.add(pair * 2) as *mut u64;
        v128_store64_lane::<0>(red_green, to);
        v128_store64_lane::<1>(red_green, to.byte_add(width * 4));
        v128_store64_lane::<0>(blue, to.byte_add(width * 8));
    }
}

/// Adds a scaled row, whose planes are `plane` apart, to the new row that covers it: so much red, green
/// and blue, times `share`.
#[no_mangle]
pub unsafe extern "C" fn add_row(
    line: In,
    plane: usize,
    to: Out,
    width: usize,
    red: f64,
    green: f64,
    blue: f64,
    share: f64,
) {
    let (red, green, blue) = (f64x2_splat(red), f64x2_splat(green), f64x2_splat(blue));
    let share = f64x2_splat(share);
    let two = |at: In| f64x2_promote_low_f32x4(v128_load64_zero(at as *const u64));
    for x in (0..width).step_by(2) {
        let line = line.add(x);
        let mixed = f64x2_add(
            f64x2_add(
                f64x2_mul(two(line), red),
                f64x2_mul(two(line.add(plane)), green),
            ),
            f64x2_mul(two(line.add(2 * plane)), blue),
        );
        let to = to.add(x);
        let sum = f32x4_demote_f64x2_zero(f64x2_add(two(to), f64x2_mul(mixed, share)));
        if x + 1 < width {
            v128_store64_lane::<0>(sum, to as *mut u64);
        } else {
            v128_store32_lane::<0>(sum, to as *mut u32);
        }
    }
}

/// For every pixel the sum of all values above and left of it.
#[no_mangle]
pub unsafe extern "C" fn sum_up(values: In, sums: *mut f64, width: usize, height: usize) {
    core::ptr::write_bytes(sums, 0, width + 1);
    for y in 0..height {
        let above = sums.add(y * (width + 1));
        let here = above.add(width + 1);
        let mut row = 0.0;
        *here = 0.0;
        for x in 0..width {
            row += *values.add(y * width + x) as f64;
            *here.add(x + 1) = *above.add(x + 1) + row;
        }
    }
}

const REACH: usize = 3;
/// 49 corners, each between -1 and 1, still fit into 16 bits at this scale.
const STEPS: f32 = 600.0;

/// How much every pixel looks like the corner of four squares: `soften(corner(level, x, y, 3))` in
/// `find-board.ts`. Also in whole steps for `search`.
#[no_mangle]
pub unsafe extern "C" fn find_corners(
    sums: *const f64,
    corners: Out,
    steps: *mut i16,
    width: usize,
    height: usize,
) {
    core::ptr::write_bytes(corners, 0, width * height + 16);
    let two = |at: *const f64| v128_load(at as *const v128);
    let stride = width + 1;
    for y in REACH..(height + 1).saturating_sub(REACH) {
        for x in (REACH..(width + 1).saturating_sub(REACH)).step_by(2) {
            let above = sums.add((y - REACH) * stride + x);
            let here = sums.add(y * stride + x);
            let below = sums.add((y + REACH) * stride + x);
            let mut one = f64x2_mul(f64x2_splat(4.0), two(here));
            for corner in [
                above.sub(REACH),
                above.add(REACH),
                below.sub(REACH),
                below.add(REACH),
            ] {
                one = f64x2_add(one, two(corner));
            }
            let mut other = two(above);
            for edge in [here.sub(REACH), here.add(REACH), below] {
                other = f64x2_add(other, two(edge));
            }
            let difference = f64x2_sub(one, f64x2_mul(f64x2_splat(2.0), other));
            let value = f64x2_div(difference, f64x2_splat((2 * REACH * REACH) as f64));
            let softened = f64x2_div(value, f64x2_add(f64x2_abs(value), f64x2_splat(0.03)));
            let to = corners.add(y * width + x);
            let softened = f32x4_demote_f64x2_zero(softened);
            if x + REACH < width {
                v128_store64_lane::<0>(softened, to as *mut u64);
            } else {
                v128_store32_lane::<0>(softened, to as *mut u32);
            }
        }
    }
    for at in (0..width * height).step_by(8) {
        let four =
            |at: In| i32x4_trunc_sat_f32x4(f32x4_nearest(f32x4_mul(load(at), f32x4_splat(STEPS))));
        let from = corners.add(at) as In;
        let eight = i16x8_narrow_i32x4(four(from), four(from.add(4)));
        v128_store(steps.add(at) as *mut v128, eight);
    }
}

/// Finds the first place with the highest score above `least` for a 7 × 7 grid of alternating
/// corners, which lie at `reach`. Writes the score and returns the place, or -1. `rows` has room for
/// as many steps as there are pixels.
///
/// Whole steps show quickly where the score can't be high enough. Only what is left is worked out as
/// exactly as in `find-board.ts`.
#[no_mangle]
pub unsafe extern "C" fn search(
    corners: In,
    steps: *const i16,
    rows: *mut i16,
    width: usize,
    height: usize,
    reach: *const u32,
    least: f64,
    score: *mut f64,
) -> i32 {
    let mut across = [0; 7];
    for (i, offset) in across.iter_mut().enumerate() {
        *offset = *reach.add(i) as usize;
    }
    let down = across.map(|offset| offset * width);
    let (last_x, last_y) = (width - across[6], height - across[6]);

    #[inline(always)]
    unsafe fn alternate(from: *const i16, offsets: &[usize; 7]) -> v128 {
        let at = |i: usize| v128_load(from.add(offsets[i]) as *const v128);
        let one = i16x8_add(i16x8_sub(at(0), at(1)), i16x8_sub(at(2), at(3)));
        i16x8_add(one, i16x8_add(i16x8_sub(at(4), at(5)), at(6)))
    }
    for y in 0..height {
        for x in (0..last_x).step_by(8) {
            let at = y * width + x;
            v128_store(rows.add(at) as *mut v128, alternate(steps.add(at), &across));
        }
    }

    let exact = |at: usize| {
        let row = |start: usize| {
            let corner = |i: usize| *corners.add(start + across[i]) as f64;
            let sum = corner(0) - corner(1) + corner(2) - corner(3) + corner(4) - corner(5);
            (sum + corner(6)) as f32 as f64
        };
        let row = |i: usize| row(at + down[i]);
        row(0) - row(1) + row(2) - row(3) + row(4) - row(5) + row(6)
    };
    // Each of the 49 corners is off by half a step at most.
    let limit = |best: f64| i16x8_splat((best * STEPS as f64) as i16 - 26);
    let mut best = least;
    let mut place = -1;
    let mut above = limit(best);
    for y in 0..last_y {
        for x in (0..last_x).step_by(16) {
            let from = rows.add(y * width + x) as *const i16;
            let one = i16x8_gt(alternate(from, &down), above);
            let two = i16x8_gt(alternate(from.add(8), &down), above);
            if !v128_any_true(v128_or(one, two)) {
                continue;
            }
            for x in x..last_x.min(x + 16) {
                let found = exact(y * width + x);
                if found > best {
                    best = found;
                    place = (y * width + x) as i32;
                }
            }
            above = limit(best);
        }
    }
    *score = best;
    place
}
