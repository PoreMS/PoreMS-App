from flask import render_template, flash, redirect, url_for, request, g, jsonify, current_app, send_file
from flask_login import current_user, login_required
from app import db
from app.main.forms import ProfileForm, PoreMSForm, DownloadForm
from app.main import bp

import os
import pandas as pd
import porems as pms
from zipfile import ZipFile


@bp.route("/", methods=["GET", "POST"])
@bp.route("/index", methods=["GET", "POST"])
@login_required
def index():
    return render_template("index.html", title="Home")


@bp.route("/profile", methods=["GET", "POST"])
@login_required
def profile():
    form = ProfileForm()

    if form.validate_on_submit():
        current_user.first_name = form.first_name.data
        current_user.last_name = form.last_name.data
        current_user.email = form.email.data

        if form.password.data:
            current_user.set_password(form.password.data)

        db.session.commit()
        flash("Your changes have been saved.")
        return redirect(url_for("main.profile"))

    elif request.method == "GET":
        form.first_name.data = current_user.first_name
        form.last_name.data = current_user.last_name
        form.email.data = current_user.email

    return render_template("profile.html", title="Porfile", form=form)


@bp.route("/porems", methods=["GET", "POST"])
@login_required
def porems():
    form = PoreMSForm()

    form.structure.choices = [(0, "α-Christobalite"), (1, "β-Christobalite")]
    form.structure.data = 1
    form.direction.choices = [(0, "x"), (1, "y"), (2, "z")]
    form.direction.data = 2
    form.volume.choices = [(0, "Cylindrical Pore"), (1, "Slit Pore")]#, (2, "Capsule Pore")]
    form.volume.data = 0

    if form.validate_on_submit():
        if form.submit.data:
            if form.volume.data==0:
                system = pms.PoreCylinder
            elif form.volume.data==1:
                system = pms.PoreSlit
            elif form.volume.data==2:
                system = pms.PoreCapsule
            size = [form.dim_x.data, form.dim_y.data, form.dim_z.data]
            diam = form.diameter.data
            res = form.reservoir.data if form.reservoir.data else 0
            hydro = [form.hydro_in.data if form.hydro_in.data else 0, form.hydro_ex.data if form.hydro_ex.data else 0]
            pore = system(size, diam, res, hydro)


            # tms = pms.gen.tms()
            # pore.attach(mol=tms, mount=0, axis=[1, 2], amount=0.3, site_type="ex", inp="molar")
            pore.finalize()
            pore.store("temp/pore/")

            df = pore.table()
            df = df.reset_index(drop=False)
            df.columns = ["Property", *df.columns[1:]]
            df.to_csv("temp/pore/table.csv", index = False)

            os.chdir("temp/")
            with ZipFile("pore.zip", "w") as zip:
                for file_name in os.listdir("pore"):
                    zip.write("pore/"+file_name)
            os.chdir("../")

            return redirect(url_for("main.properties"))

        # elif form.download.data:
        #     if os.path.exists("temp/pore.zip"):
        #         return send_file("../temp/pore.zip", as_attachment=True)


    return render_template("porems.html", title="PoreMS", form=form)


@bp.route("/properties", methods=["GET", "POST"])
@login_required
def properties():
    form = DownloadForm()

    df = pd.read_csv("temp/pore/table.csv")
    table = df.to_html(classes=["table table-light table-sm table-bordered table-striped table-hover"], header="true", index=False)

    if form.validate_on_submit():
        if form.download.data:
            if os.path.exists("temp/pore.zip"):
                return send_file("../temp/pore.zip", as_attachment=True)


    return render_template("properties.html", title="PoreMS", form=form, table=table)
