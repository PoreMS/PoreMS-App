from flask import render_template, flash, redirect, url_for, request, g, jsonify, current_app, send_file
from flask_login import current_user, login_required
from app import db
from app.main.forms import ProfileForm, PoreMSForm
from app.main import bp

import os
import porems as pms
from zipfile import ZipFile


@bp.route('/', methods=['GET', 'POST'])
@bp.route('/index', methods=['GET', 'POST'])
@login_required
def index():
    form = PoreMSForm()

    if form.validate_on_submit():
        if form.submit.data:
            pore = pms.PoreCylinder([8, 8, 10], 4.8, 5.5)
            tms = pms.gen.tms()
            pore.attach(mol=tms, mount=0, axis=[1, 2], amount=0.3, site_type="ex", inp="molar")
            pore.finalize()
            pore.store("temp/pore/")

            os.chdir('temp/')
            with ZipFile("pore.zip", 'w') as zip:
                for file_name in os.listdir("pore"):
                    zip.write("pore/"+file_name)
            os.chdir('../')

        elif form.download.data:
            if os.path.exists("temp/pore.zip"):
                return send_file("../temp/pore.zip", as_attachment=True)


    return render_template('index.html', title='Home', form=form)


@bp.route('/profile', methods=['GET', 'POST'])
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
        flash('Your changes have been saved.')
        return redirect(url_for('main.profile'))

    elif request.method == 'GET':
        form.first_name.data = current_user.first_name
        form.last_name.data = current_user.last_name
        form.email.data = current_user.email

    return render_template('profile.html', title='Porfile', form=form)
