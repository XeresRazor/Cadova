# Publishing a Web Customizer

Turn a parametric model into a web page where anyone can adjust its parameters, see a live 3D preview and download the result.

## Overview

The `generate-customizer` command builds a web customizer for one of your models. The result is a folder of static files that you can put on any web server. When a visitor opens the page, a form lets them change the model's parameters, a 3D preview updates as they do, and a button downloads the finished model in the format you set with ``ModelOptions/format3D(_:)`` or ``ModelOptions/format2D(_:)``. A 2D model downloads as SVG unless you choose a format.

The model runs entirely in the visitor's browser, compiled to WebAssembly. There's no server doing the work, so any static hosting will do: GitHub Pages, Netlify, an S3 bucket or a folder on your own web server.

## Preparing Your Model

A customizer offers whatever parameters your model declares with ``Parameter``. Give each one a label, which is what the page calls it, and a default value. A range, a step, a unit and a description, wherever they make sense, help the page offer the right controls. We recommend declaring parameters in the model and passing their values to your geometry:

```swift
await Model("scoop") {
    @Parameter("Volume", in: 20...100, step: 1, unit: "ml", description: "How much the scoop holds")
    var volume = 30.0

    @Parameter("Hanging hole", description: "Put a hole in the end of the handle for hanging it up")
    var hangingHole = true

    @Parameter("Quality", description: "Smoothness of the curved surfaces. Draft builds fastest.")
    var quality = Quality.standard

    Scoop(volume: volume, hangingHole: hangingHole, quality: quality)
}

enum Quality: String, ParameterChoice {
    case draft, standard, fine
}
```

Each type of parameter gets its own kind of control:

| Parameter type | Control |
|---|---|
| `Double`, `Int` | A number field, plus a slider when the parameter has a range, and the unit after it if the parameter has one |
| `Angle` | A number field in degrees, plus a slider when the parameter has a range |
| `Bool` | A switch |
| ``Color`` | A color picker |
| A ``ParameterChoice`` enum | Buttons for up to four cases, a menu for more |
| `String` | A text field |

A parameter is identified by the file it's declared in and its label. Moving a declaration within its file, or editing the code around it, keeps its identity, so settings files that visitors saved still fit. Renaming its label or moving it to another file makes it a new parameter, which starts at its default. A label can therefore only be declared once in a file: when two declarations in one file have the same label, the build fails with an error that names the label, the file and the lines of both. Parameters in different files can share a label, and are still separate parameters. When you build a model yourself, its parameters have their default values.

Parameters can also be declared elsewhere in a model's code, such as in a geometry's `body` or as properties of your own geometry types. A parameter declared as a property is one parameter however many times the geometry is used, so `Plate(columns: 3)` and `Plate(columns: 6)` in the same model share a single control. Declared in the model instead, each with a label of its own, each gets a control of its own. Cadova warns in the browser's console when uses of one parameter have different defaults or settings.

The page's heading and introduction come from the model's ``Metadata``, and a line below them names its author and license:

```swift
await Model("scoop") {
    Metadata(
        title: "Coffee Scoop",
        description: "A scoop that holds an exact amount of coffee.",
        author: "Ada Lovelace",
        license: "MIT"
    )
    // Parameters and geometry, as above
}
```

A description keeps its line breaks, and web addresses in it become links. Metadata can depend on parameters like geometry can, and the page updates it with every build, so a description can report something the model works out:

```swift
@Parameter("Spacing", in: 18...40, unit: "mm") var spacing = 18.0
let panel = PatchPanel(spacing: spacing)
Metadata(description: "A rack panel for keystone modules.\n\nNumber of slots: \(panel.slotCount)")
```

### Several Models

When a project has more than one model with parameters, the page gets a tab for each, in the order they're declared, so visitors can switch between them. The project's own ``Metadata`` provides the page's heading and introduction, or without a title, the page is named after your executable product. Each model's title names its tab. A model without a title of its own is named after the model instead:

```swift
await Project {
    Metadata(title: "Kitchen Set", description: "A jar and a lid that fit together.")

    await Model("jar") {
        Metadata(title: "Jar", description: "Holds about half a liter.")
        Jar()
    }
    await Model("lid") {
        Lid()
    }
}
```

Models share a parameter's value when they use the same declaration of it. If the jar and the lid each declare a parameter of their own, such as "Jar diameter" and "Lid diameter", changing one on its tab leaves the other alone. Declared in the same file, they need different labels, since two "Diameter" declarations in one file are an error. To give them one value, declare the parameter once, in the project or in a ``Group``:

```swift
await Project {
    @Parameter("Diameter", in: 40...120, unit: "mm") var diameter = 60.0

    await Model("jar") {
        Jar(diameter: diameter)
    }
    await Model("lid") {
        Lid(diameter: diameter + 2)
    }
}
```

Changing the diameter on either tab changes it for both. Like any parameter, it only appears on the tabs of models that read it. If the project or group reads it in its own content, such as to work out another value from it, it appears on every model's tab, since any of them could use that value.

To find a model's parameters, Cadova records every parameter that's created or read while the model builds, and it does so for every build. So a parameter that only matters for some choices appears on the page when it does, and goes away when it doesn't, keeping its value in case it comes back:

```swift
switch shape {
case .cylinder:
    @Parameter("Diameter", in: 20...150, unit: "mm") var diameter = 60.0
    Cylinder(diameter: diameter, height: height)
case .box:
    @Parameter("Width", in: 20...150, unit: "mm") var width = 80.0
    Box(x: width, y: width, z: height)
}
```

### Organizing parameters

A model with many parameters is easier to use when they are grouped. Give a parameter a `section` and the page lists it under a heading with that name:

```swift
@Parameter("Width", in: 20...150, unit: "mm", section: "Size") var width = 80.0
@Parameter("Height", in: 20...150, unit: "mm", section: "Size") var height = 40.0
@Parameter("Wall thickness", in: 1...6, unit: "mm", section: "Strength") var wall = 2.0
@Parameter("Quality") var quality = Quality.standard
```

Sections appear in the order their first parameter is declared, and parameters keep their order within a section. Parameters without a section stay together, without a heading, at the position of the first of them. A section is a block with a header that shows its name and how many parameters it has. Click the header, or press Return or Space on it, to collapse or open the block. Every section starts open, and the page remembers each one's state in the visitor's browser, separately for each page.

A section only affects how the page looks. It isn't part of a parameter's identity, so models that use one declaration with different sections still share its value.

Each parameter can also be folded away on its own. The small arrow beside its label hides its description and control and leaves the label, and the help button if it has one, and its reset button while it has a changed value. A folded parameter keeps its value and the model still uses it. The page remembers folded parameters too. Clicking the label of a folded parameter opens it again; otherwise a click on the label moves focus to the control, as usual. A `Bool` parameter is the exception: its switch sits in the label's row, so folding it would hide almost nothing, and it has no arrow and never folds. Clicking its label flips the switch.

When any parameter has a section, or the model has more than twelve parameters, the page offers a search box above the parameters, which is otherwise left out. When a parameter has a section, it also offers "Expand all" and "Collapse all" buttons beside it. The search shows the parameters whose label, section name or description contains what you type, ignoring case. While searching, sections with a match are open, whatever state they were left in, and the others are hidden. Clearing the search brings back the sections as they were.

### Help for parameters

A description is a single line of plain text under the label. For more, such as an explanation with a picture, give the parameter `help`. The page shows a small `?` button beside the label, and clicking it opens a popover with the help below the button. It closes when you click elsewhere, press Escape, open another one, or switch to another model. On a narrow screen it is a sheet along the bottom of the window.

```swift
// Text only. A string literal is help text.
@Parameter("Fold count", in: 1...8, section: "Folds",
           help: "How many times the strip is folded.\nSee https://example.com/folding")
var folds = 3

// An image only
@Parameter("Fold angle", in: 10...90, unit: "°", help: .image("folds.svg", alt: "The angle between two folds"))
var angle = 45.0

// Text and an image
@Parameter("Lip", help: ParameterHelp(text: "The lip holds the strip in place.", image: "lip.png", alt: "A cross-section of the lip"))
var lip = true
```

Help text keeps its line breaks, and web addresses in it become links. Help with neither text nor an image is ignored.

An image is either an address that starts with `http://` or `https://`, which the page uses as it is, or the name of an image file in your package's resources. Add the file to your target's resources, with `.copy` or `.process` in the manifest, as described under Resources below. The page finds it next to itself, among the resource files the customizer copies, so `"folds.svg"` matches a file with that name, and a name with a directory, such as `"Images/folds.svg"`, matches that path in a resource bundle. Browsers show `.svg`, `.png`, `.jpg`, `.jpeg`, `.webp` and `.gif` files. Since the page downloads every resource when it loads, keep help images small.

### Resetting parameters

When a parameter's value differs from its default, a small button with a circular arrow appears beside its label, after the help button if there is one. It resets that parameter alone to its default and builds the model again. Its tooltip, which screen readers also announce, names the default the way the page shows it, with its unit, such as "Reset Width to 40 mm", "Reset Thick to off" or "Reset Corners to Rounded". The button goes away once the value is back at its default, whether the button, the control itself, "Reset to defaults" or a loaded settings file put it there. A number counts as its default when it's as near to it as its step allows, and a color in any form of the same color. A build that changes a parameter's default, such as one that depends on another value, updates the button too.

The button stays beside the label when the parameter is folded, so a folded parameter still shows that it has been changed and can still be reset. After a reset, the focus moves to the parameter's control, or to its fold arrow when it's folded. "Reset to defaults", at the end of the settings, resets every parameter of the model on screen at once, including the ones it isn't showing.

### Saving and loading settings

Below the page's heading, "Save settings" and "Load settings" keep a configuration in a file, to come back to it later or share it. They appear once the model has loaded, on any page with parameters to change.

Save settings writes every value that differs from its default, for every model on the page, and which model is on screen. Browsers that can ask where to save a file do so; the others download it. The file is named after the product, with the product as its extension: a product called `sprue-holder` saves `sprue-holder.sprue-holder`. In the name and the extension, letters are lower case, and anything other than letters and digits, such as spaces or dots, becomes a hyphen. Load settings opens a file with that extension, or a `.json` file.

The file is JSON:

```json
{
  "format": "cadova-configuration",
  "version": 1,
  "product": "sprue-holder",
  "model": "holder",
  "values": {
    "4f1c2a9e07d3c1b85e6a0f2d9c4b7a31": 60,
    "9b07d3c1c2e8a4104f1c2a9e5d6b8f07": "square",
    "c2e8a4105d6b8f079b07d3c14f1c2a9e": true
  }
}
```

The keys under `values` are the ones the page uses for the parameters. Each is a string of 32 hexadecimal digits that stands for the file the parameter is declared in and its label, and doesn't reveal either. Models that share a parameter share its value in the file too. A file keeps fitting the customizer as the model is edited, including when declarations move within their files. A value whose parameter was renamed, or moved to another file, no longer matches it: the page keeps or ignores it like the value of any parameter it doesn't know, as described below, and the parameter keeps its default.

Loading a file replaces every changed value on the page with the file's, builds the model again, and switches to the model it names, if the page has it. The page refuses a file as a whole, and changes nothing, when it isn't JSON, isn't a settings file, was saved from another product's customizer, or comes from a newer version of the format than the page reads.

Otherwise the page goes through the file's values. A value for a parameter the page knows has to be of the kind the parameter takes: a number for a number, `true` or `false` for a switch, one of the options for a choice, and a color as `#rrggbb` or `#rrggbbaa`. A value of the wrong kind is ignored. A parameter the page doesn't know yet, such as one that only appears for some choice, or on a model that hasn't been built since the page opened, keeps its value if it is a number, `true` or `false`, or text, and the value applies when the parameter appears, the way the page keeps the values of fields it hides. Anything else is ignored: lists, objects, `null`, names longer than 200 characters, and text longer than 10,000 characters.

Numbers are kept as the file has them, and, like any value on the page, are brought into the parameter's range and onto its step when they're used. So a value whose range depends on another one in the same file, such as a number of holes that depends on the width, takes effect once the build with the new width widens its range. Until then its field shows the value brought into the range it has.

A line under the buttons says what happened, such as "Loaded 14 settings. 3 more apply when their fields appear. 1 ignored." The ignored values, each with the reason, are listed in the browser's console.

### Resources

Files your package includes as resources, with `.copy` or `.process` in its manifest, come along to the customizer, from your package and from its dependencies. Your code finds them through `Bundle.module` as it does natively, so nothing changes in how you read them:

```swift
.executableTarget(
    name: "Labels",
    dependencies: ["Cadova"],
    resources: [.copy("Inter-Bold.ttf")]
)
```

The page downloads every resource when it loads, so keep large files out of resources the model doesn't need. Look resources up without a subdirectory: in WebAssembly, Foundation currently gets the path wrong for a resource in a subdirectory, so copy files individually rather than as a folder.

Resources are also how to use text: ``Text`` normally finds fonts installed on the system, and the browser has none it can use. Include a font file as a resource and name it explicitly:

```swift
let font = Bundle.module.url(forResource: "Inter-Bold", withExtension: "ttf")
Text("Hello").withFont("Inter", style: "Bold", from: font)
```

Publishing a customizer distributes its resources, so only include fonts whose license allows that, such as fonts under the SIL Open Font License.

### Previews and Downloads

A model is normally oriented for printing, which isn't always the best way to look at it. A sign that prints face down shows the preview its back. Read ``EnvironmentValues/buildDestination`` to tell the customizer's preview from the file it downloads, and from a model file you build yourself.

## Installing the Toolchain

Building for WebAssembly needs the Swift 6.4.0 toolchain from swift.org. The Swift that comes with Xcode can't be used for this, even when it's the same version. Install it with [swiftly](https://www.swift.org/install):

```
$ swiftly install 6.4.0
```

If swiftly can't find 6.4.0, update it first with `swiftly self-update`. On macOS, you can also install [swift.org's package](https://download.swift.org/swift-6.4.0-release/xcode/swift-6.4.0-RELEASE/swift-6.4.0-RELEASE-osx.pkg) directly. You don't need to switch to this toolchain for your everyday work; the command finds it by itself. If you've installed it somewhere unusual, set `CADOVA_WASM_TOOLCHAIN` to the toolchain's directory, the one that contains `usr/bin`.

On Windows, use [swift.org's installer](https://download.swift.org/swift-6.4.0-release/windows10/swift-6.4.0-RELEASE/swift-6.4.0-RELEASE-windows10.exe). SwiftPM can't build on Windows when several versions of Swift are installed side by side, so uninstall any others first.

Building customizers works on macOS, Linux and Windows.

## Generating the Customizer

Run the command from your package's directory:

```
$ swift package generate-customizer
```

The command comes with Cadova. It asks for permission to download Swift's WebAssembly SDK and Binaryen, and to write the customizer into your package. Where there's no terminal to ask in, such as in CI, grant them with options instead:

```
$ swift package --allow-network-connections all:443 --allow-writing-to-package-directory generate-customizer
```

The first run compiles Cadova and its dependencies for WebAssembly, which takes a few minutes. Later runs only rebuild what changed.

The command takes these options:

- `--product NAME` picks the executable product to build, if your package has more than one.
- `--model NAME` limits the page to a single model, without tabs. Without it, the page offers every model that has parameters.
- `--output DIR` picks where the customizer goes. The default is `Customizer` in your package.
- `--source-url URL` links the page to your model's source code, next to its author and license.

## Previewing Locally

The page doesn't work when opened directly from disk, because browsers block the requests it makes to load the model. Serve the folder over HTTP to try it:

```
$ python3 -m http.server --directory Customizer 8000
```

Then open `http://localhost:8000`.

Anything your model prints with `print()` goes to the browser's console, along with each build's time and Cadova's warnings, so you can debug a model in the customizer much as you would natively. If a build fails, the page also shows the error over the model view.

## Publishing

Upload the whole generated folder to any static web host. It includes `licenses.html`, which the page links to, with the licenses of everything the customizer is built with: Cadova, the other packages your model depends on, and the libraries they include. `model.wasm` is about 18 MB but compresses to around 5 MB, so check that your host compresses `.wasm` files. Everything the page needs is in the folder, so it loads nothing from other sites.

### Publishing on GitHub Pages

If your package is on GitHub, Cadova's GitHub action can build the customizer and publish it on GitHub Pages every time you push. In your repository's settings, under Pages, set the source to GitHub Actions. Then add a workflow such as `.github/workflows/customizer.yml`:

```yaml
name: Customizer

on:
  push:
    branches: [ main ]
  workflow_dispatch:

permissions:
  contents: read
  pages: write
  id-token: write

concurrency:
  group: pages
  cancel-in-progress: false

jobs:
  publish:
    runs-on: ubuntu-latest
    environment:
      name: github-pages
      url: ${{ steps.deployment.outputs.page_url }}

    steps:
    - uses: actions/checkout@v4
    - uses: tomasf/Cadova/Actions/BuildCustomizer@1.1.0
    - id: deployment
      uses: actions/deploy-pages@v4
```

The action installs the Swift toolchain that your package's version of Cadova builds customizers with, which it finds through `Package.resolved`, so commit that file. The action runs on Linux and takes these optional inputs:

- `package-path` is your package's directory, if it isn't the root of the repository.
- `product`, `model` and `output` work like the command's options of the same names.
- `source-url` is where the page links to your source code. It's your repository unless you say otherwise, and an empty value leaves the link out.
- `upload-pages-artifact: false` builds the customizer without uploading it, for publishing it elsewhere. The `path` output says where it is.
- `cache: false` turns off caching. The action normally caches the toolchain and the build, so after the first run, which takes several minutes, it only rebuilds your own code.

## Limitations

A model runs differently in a browser than on your computer, so a few things don't work yet:

- ``Text`` can only use fonts included as resources. Text that relies on system fonts fails to build.
- ICU's data, which formats dates and numbers for different locales, is left out to save 34 MB. Code that needs it, such as `DateFormatter` and `NumberFormatter`, stops the build.
- Models build on a single thread, so complex models take longer than they do natively.
- The browser gives a model less stack space, so a model that builds natively can still run out of it in the browser and fail.

## See Also

- <doc:ModelAndProject>
